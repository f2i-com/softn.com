import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mark } from '@softn/brand';
import { ChangeMenu, MenuButton, menuStyles, type ChangeWay } from './MenuButton';

export interface TabInfo {
  id: string;
  name: string;
  icon?: string;
  /** The app's slug in the site's directory, when it was opened from there. */
  directorySlug?: string;
}

interface FrameBarProps {
  tab: TabInfo;
  /** Back to the runtime's home. The app keeps running behind it. */
  onHome: () => void;
  /** Stop the app and go home. */
  onClose: () => void;
  /** Fold the bar away so the app has the whole viewport. */
  onHide: () => void;
  /** The element to put into fullscreen: the shell, bar and app together. */
  fullscreenTarget: React.RefObject<HTMLElement>;
  /** Hands the running app's bundle back as a file. */
  onDownload?: (id: string) => void;
  /**
   * Where a copy of the running app can be opened to change it, and what does
   * it. Given once the host knows the app and that the copy is whole: "Change
   * it" is drawn then and not before, so it never appears and goes again.
   */
  changeWays?: readonly ChangeWay[];
  onChange?: (id: string, way: ChangeWay) => void;
  /** Hands the running app to the publish page. Offered for an app the directory does not have. */
  onPublish?: (id: string) => void;
  /** The version whose data the app went on with, still on this device as it was then, and going back to it. */
  goBack?: { version: string; run: (id: string) => void };
  /** Opens, or puts away, the host's own editor beside the running app, for a host that has one for this app. */
  onEdit?: (id: string) => void;
  /** The host's editor is open on this app: the menu offers to stop. */
  editing?: boolean;
  /** Opens, or puts away, what a person who builds apps looks at one with (DeveloperPanel). */
  onTools?: (id: string) => void;
  toolsOpen?: boolean;
  /** Shows which apps this one uses, and which use it, for an app that speaks of any. */
  onConnections?: (id: string) => void;
  /**
   * What Home is called and does. The runtime's bar goes back to the runtime
   * with the app still running; the site's play page has no runtime behind
   * it, so its Home is the directory and Close leaves for the app's page.
   */
  homeLabel?: string;
  homeTitle?: string;
  closeTitle?: string;
  /** Told the place the permission bar puts its mark in, and its way back (`PermissionSlot`). */
  permissionSlotRef?: (slot: HTMLElement | null) => void;
}

/*
 * The slim bar over a running app — the same one the site draws over an app
 * playing from its directory page, so an app looks the same wherever it was
 * opened from. It names the app, offers the way home and the way out, and
 * folds to a corner tab when the app wants every pixel. Drawn from the shared
 * tokens, and uncoloured: coral means the language and mint the machine, and
 * a Close button is neither. Its buttons are the product bar's outlined chip
 * (its GitHub link), so the two bars read as one family.
 */
const frameBarStyles = `${menuStyles}
  .softn-frame-bar {
    position: relative;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    /* The product bar's height and inset, so the mark stays where it was
       when the app opened: same size, same spot, only the bar around it
       changes. */
    min-height: 3rem;
    padding: 0.35rem var(--gutter);
    background: var(--ink-2);
    border-bottom: 1px solid var(--line-soft);
    font-family: var(--body);
    font-size: 0.8125rem;
    color: var(--dim);
    user-select: none;
  }
  .softn-frame-home {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.25rem 0.5rem 0.25rem 0.3rem;
    margin-left: -0.3rem;
    border: none;
    border-radius: 7px;
    flex-shrink: 0;
    background: transparent;
    color: var(--paper);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
    min-width: 0;
    transition: background 160ms var(--ease);
  }
  .softn-frame-home svg { flex-shrink: 0; }
  .softn-frame-home:hover { background: var(--ink-3); }
  .softn-frame-home:focus-visible { outline: 2px solid var(--focus, var(--paper)); outline-offset: 2px; }
  .softn-frame-home small {
    font-size: 0.8125rem;
    color: var(--dim);
    font-weight: 400;
  }
  .softn-frame-name {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    color: var(--paper);
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .softn-frame-name-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .softn-frame-icon {
    width: 18px; height: 18px;
    border-radius: 5px;
    flex-shrink: 0;
    object-fit: cover;
  }
  .softn-frame-icon-letter {
    width: 18px; height: 18px;
    border-radius: 5px;
    background: var(--ink-3);
    border: 1px solid var(--line);
    display: inline-flex; align-items: center; justify-content: center;
    font-family: var(--display);
    font-size: 0.65rem; font-weight: 700; color: var(--paper);
    flex-shrink: 0;
  }
  .softn-frame-left {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }
  .softn-frame-sep { color: var(--line-strong); }
  .softn-frame-actions {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    flex-shrink: 0;
  }
  .softn-frame-btn {
    font-family: var(--body);
    font-size: 0.8125rem;
    color: var(--dim);
    background: transparent;
    border: 1px solid var(--line);
    border-radius: 7px;
    padding: 0.25rem 0.65rem;
    cursor: pointer;
    white-space: nowrap;
    transition: color 160ms var(--ease), border-color 160ms var(--ease);
  }
  .softn-frame-btn:hover { color: var(--paper); border-color: var(--dimmer); background: var(--ink-3); }
  .softn-frame-btn:focus-visible { outline: 2px solid var(--focus, var(--paper)); outline-offset: 2px; }
  /* Close stops the app, so it is set apart by weight and edge rather than by
     an accent: it was coral, the colour that means "the SoftN language". */
  .softn-frame-close { color: var(--paper); border-color: var(--line-strong); }
  .softn-frame-close:hover { border-color: var(--paper); background: var(--ink-3); }
  /* No box of its own: what is put in it is one of the bar's actions. */
  .softn-frame-slot { display: contents; }
  .softn-frame-permission { display: inline-flex; align-items: center; gap: 0.375rem; color: var(--paper); }
  /* Heavier than the rest of the bar: it is what SoftN says can be done with every app. */
  .softn-frame-change { color: var(--paper); border-color: var(--line-strong); font-weight: 600; }
  .softn-frame-mobile-icon, .softn-frame-menu-item.softn-frame-phone-only { display: none; }

  @media (max-width: 640px) {
    .softn-frame-bar { padding: 0.3rem var(--gutter); gap: 0.4rem; }
    .softn-frame-btn { padding: 0.35rem 0.5rem; }
    .softn-frame-hide-label, .softn-frame-home small { display: none; }
  }
  @media (pointer: coarse) {
    .softn-frame-btn, .softn-frame-home { min-height: 44px; min-width: 44px; }
  }
  @media (max-width: 480px) {
    .softn-frame-bar { padding: 0.2rem 0.65rem; }
    .softn-frame-btn:not(.softn-frame-change), .softn-frame-bar .softn-frame-menu-btn { width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center; }
    .softn-frame-change { min-height: 44px; }
    .softn-frame-mobile-label, .softn-frame-sep { display: none; }
    .softn-frame-home { min-width: 0; padding-right: 0; }
    .softn-frame-mobile-icon { display: inline-flex; }
    .softn-frame-actions { gap: 0.25rem; }
    /* A phone has room for the app's name, so what is pressed least is in the menu. */
    .softn-frame-btn.softn-frame-wide-only { display: none; }
    .softn-frame-menu-item.softn-frame-phone-only { display: flex; }
    /* Under the bar's edge: as wide as a menu is, it left the screen when it hung from its button. */
    .softn-frame-bar .softn-frame-menu { position: static; }
    .softn-frame-bar .softn-frame-menu-list { right: 0.65rem; }
  }
`;

/** Copies the address that opens the app anywhere; where the browser refuses, shows it to be copied by hand. */
function CopyShareLink({ share, close }: { share: string; close: () => void }): React.ReactElement {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const gone = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(share);
      if (gone.current) return;
      setState('copied');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(close, 900);
    } catch {
      if (!gone.current) setState('failed');
    }
  };
  return (
    <>
      <button type="button" role="menuitem" className="softn-frame-menu-item" onClick={() => { void copy(); }}>
        {state === 'copied' ? 'Copied' : 'Copy share link'}
      </button>
      {state === 'failed' && (
        <div className="softn-frame-menu-note" role="status">
          Could not copy automatically. Select and copy this link:
          <input aria-label="Share link" readOnly value={share} onFocus={(event) => event.currentTarget.select()} />
        </div>
      )}
    </>
  );
}

export function FrameBar({
  tab,
  onHome,
  onClose,
  onHide,
  fullscreenTarget,
  onDownload,
  changeWays = [],
  onChange,
  onPublish,
  goBack,
  onEdit,
  editing = false,
  onTools,
  onConnections,
  toolsOpen = false,
  homeLabel = 'Runtime',
  homeTitle = 'Back to Runtime. The app keeps running.',
  closeTitle = 'Stop the app and go back to Runtime',
  permissionSlotRef,
}: FrameBarProps): React.ReactElement {
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState<string | null>(null);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === fullscreenTarget.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, [fullscreenTarget]);

  const toggleFullscreen = useCallback(async () => {
    const el = fullscreenTarget.current;
    if (!el) return;
    setFullscreenError(null);
    try {
      if (document.fullscreenElement !== el) {
        if (!el.requestFullscreen) throw new Error('Fullscreen is unavailable');
        await el.requestFullscreen();
      } else await document.exitFullscreen?.();
    } catch {
      setFullscreenError('Fullscreen is unavailable. Hide the bar for more room.');
    }
  }, [fullscreenTarget]);

  // "Change it" and "Stop editing" stand in one place, and pressing either puts the other there: the keyboard goes to it.
  const changeRef = useRef<HTMLSpanElement>(null);
  const pressed = useRef(false);
  const edit = (onEdit: (id: string) => void): void => {
    pressed.current = true;
    onEdit(tab.id);
  };
  useEffect(() => {
    if (pressed.current && changeRef.current && document.activeElement?.contains(changeRef.current)) changeRef.current.querySelector('button')?.focus();
    pressed.current = false;
  }, [editing]);

  const slug = tab.directorySlug ? encodeURIComponent(tab.directorySlug) : null;
  const fullscreenLabel = fullscreen ? 'Exit fullscreen' : 'Fullscreen';

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: frameBarStyles }} />
      {/* data-softn-host: the bar is the runtime's own, so an app listening on
          its window is told nothing of a press on it (core's appHears). */}
      <div className="softn-frame-bar" data-softn-host="">
        <div className="softn-frame-left">
          {/* Named by what it shows, "SoftN Runtime", so the words on screen
              are the words a voice user says (WCAG 2.5.3); what it does is
              its description, from the title. */}
          <button type="button" className="softn-frame-home" onClick={onHome} title={homeTitle}>
            <Mark size={22} radius={6} title="SoftN" />
            <small>{homeLabel}</small>
          </button>
          <span className="softn-frame-sep" aria-hidden="true">/</span>
          <span className="softn-frame-name">
            {tab.icon ? (
              <img src={tab.icon} alt="" className="softn-frame-icon" />
            ) : (
              <span className="softn-frame-icon-letter" aria-hidden="true">{tab.name.charAt(0).toUpperCase()}</span>
            )}
            <span className="softn-frame-name-label" title={tab.name}>{tab.name}</span>
          </span>
        </div>
        <span className="softn-frame-actions">
          {permissionSlotRef && <span ref={permissionSlotRef} className="softn-frame-slot" />}
          <span ref={changeRef} className="softn-frame-slot">
          {editing && onEdit ? (
            <button type="button" className="softn-frame-btn softn-frame-change" onClick={() => edit(onEdit)}>Stop editing</button>
          ) : (
            <ChangeMenu
              key={`change-${tab.id}`}
              app={tab.name}
              ways={onChange ? changeWays : []}
              onChange={(way) => onChange?.(tab.id, way)}
              onHere={onEdit && (() => edit(onEdit))}
              className="softn-frame-btn softn-frame-change"
            />
          )}
          </span>
          <MenuButton key={tab.id} label="⋯" name={`More for ${tab.name}`} title={`More for ${tab.name}`} menuLabel={`Actions for ${tab.name}`}>
            {(close) => (
              <>
                {onDownload && (
                  <button type="button" role="menuitem" className="softn-frame-menu-item" onClick={() => { close(); onDownload(tab.id); }}>
                    Download .softn
                  </button>
                )}
                {slug && (
                  <>
                    <a role="menuitem" className="softn-frame-menu-item" href={`/app/${slug}`}>
                      App page
                    </a>
                    <CopyShareLink share={`${window.location.origin}/app/${slug}`} close={close} />
                  </>
                )}
                {goBack && (
                  <button type="button" role="menuitem" className="softn-frame-menu-item" onClick={() => { close(); goBack.run(tab.id); }}>
                    Go back to version {goBack.version}
                    <small>With your data as it was before the update</small>
                  </button>
                )}
                <button type="button" role="menuitem" className="softn-frame-menu-item softn-frame-phone-only" onClick={() => { close(); void toggleFullscreen(); }}>
                  {fullscreenLabel}
                </button>
                <button type="button" role="menuitem" className="softn-frame-menu-item softn-frame-phone-only" onClick={() => { close(true); onHide(); }}>
                  Hide bar
                </button>
                {onConnections && (
                  <button type="button" role="menuitem" className="softn-frame-menu-item" onClick={() => { close(true); onConnections(tab.id); }}>
                    Connections
                  </button>
                )}
                {onTools && (
                  <button type="button" role="menuitem" className="softn-frame-menu-item" onClick={() => { close(true); onTools(tab.id); }}>
                    {toolsOpen ? 'Close developer tools' : 'Developer tools'}
                    {!toolsOpen && <small>Its requests, databases and console, for people who build apps</small>}
                  </button>
                )}
                {!slug && onPublish && (
                  <div className="softn-frame-menu-note">
                    <button type="button" role="menuitem" onClick={() => { close(); onPublish(tab.id); }}>Publish it</button> to share it with a link.
                  </div>
                )}
              </>
            )}
          </MenuButton>
          {/* Each name is the label the button shows, which a phone turns into
              an icon or has in the menu; the title says more. */}
          <button type="button" className="softn-frame-btn softn-frame-wide-only" onClick={onHide} aria-label="Hide bar" title="Hide this bar and give the app the whole screen">
            Hide <span className="softn-frame-hide-label">bar</span>
          </button>
          <button type="button" className="softn-frame-btn softn-frame-wide-only" onClick={() => { void toggleFullscreen(); }} aria-label={fullscreenLabel} title={fullscreenLabel}>
            {fullscreenLabel}
          </button>
          <button type="button" className="softn-frame-btn softn-frame-close" onClick={onClose} aria-label="Close" title={closeTitle}>
            <span className="softn-frame-mobile-label">Close</span><span className="softn-frame-mobile-icon" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m6 6 12 12M6 18 18 6" /></svg></span>
          </button>
        </span>
      </div>
      {fullscreenError && <div className="softn-frame-menu-note" role="status" data-softn-host="" style={{ position: 'absolute', top: '3rem', right: '0.75rem', maxWidth: 'min(320px, calc(100vw - 24px))', zIndex: 60, background: 'var(--ink-2)', border: '1px solid var(--line)', borderRadius: '8px' }}>
        {fullscreenError} <button type="button" className="softn-frame-btn" onClick={() => setFullscreenError(null)} aria-label="Dismiss fullscreen message">×</button>
      </div>}
    </>
  );
}
