import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CHANGE_HERE, CHANGE_WAYS, type ChangeWay } from './changeWays';

/*
 * A button that opens a short list of actions under it: "Change it" and "..."
 * in the bar over a running app, and on a saved app's card at home. The host
 * page draws `menuStyles` once.
 */
export const menuStyles = `
  .softn-frame-menu { position: relative; display: flex; align-items: center; }
  .softn-frame-menu-btn {
    width: 32px; height: 30px;
    display: flex; align-items: center; justify-content: center;
    background: transparent; border: 1px solid var(--line); border-radius: 7px;
    color: var(--dim); font: inherit; font-size: 1rem; letter-spacing: 0.08em; cursor: pointer;
    transition: color 160ms var(--ease), border-color 160ms var(--ease), background 160ms var(--ease);
  }
  .softn-frame-menu-btn:hover, .softn-frame-menu [aria-expanded="true"] { color: var(--paper); border-color: var(--dimmer); background: var(--ink-3); }
  .softn-frame-menu-btn:focus-visible, .softn-frame-menu-item:focus-visible { outline: 2px solid var(--focus, var(--paper)); outline-offset: -2px; }
  .softn-frame-menu-list {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    min-width: 240px;
    max-width: min(320px, calc(100vw - 16px));
    background: var(--ink-2);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 4px;
    box-shadow: var(--shadow);
    z-index: 60;
    display: flex;
    flex-direction: column;
    cursor: auto;
  }
  .softn-frame-menu-item {
    display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 2px;
    padding: 9px 10px; border-radius: 6px;
    color: var(--paper); font: inherit; font-size: 0.8125rem; text-align: left;
    background: transparent; border: none; cursor: pointer; text-decoration: none;
    white-space: normal; line-height: 1.35;
  }
  .softn-frame-menu-item small { color: var(--dim); font-size: 0.75rem; font-weight: 400; }
  /* Under the list, to outrank a page's own a:hover, which turned a link here theme blue. */
  .softn-frame-menu-list .softn-frame-menu-item:hover,
  .softn-frame-menu-list .softn-frame-menu-item:focus-visible {
    background: var(--ink-3);
    color: var(--paper);
    text-decoration: none;
    box-shadow: inset 2px 0 0 var(--mint);
  }
  .softn-frame-menu-note { color: var(--dim); font-size: 0.75rem; padding: 6px 10px 8px; line-height: 1.4; }
  .softn-frame-menu-note button { padding: 0; border: 0; background: none; font: inherit; color: var(--paper); text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
  .softn-frame-menu-note button:hover { color: var(--mint); }
  .softn-frame-menu-note button:focus-visible { outline: 2px solid var(--focus, var(--paper)); outline-offset: 2px; }
  .softn-frame-menu-note input { width: 100%; margin-top: 6px; padding: 6px; border: 1px solid var(--line); border-radius: 5px; color: var(--paper); background: var(--ink); font: inherit; }
  .softn-frame-menu-sep { height: 1px; background: var(--line-soft); margin: 4px 6px; }
  @media (pointer: coarse) {
    .softn-frame-menu-btn { min-height: 44px; min-width: 44px; }
    .softn-frame-menu-item { min-height: 44px; }
    .softn-frame-menu-note button { min-height: 44px; }
  }
`;

export interface MenuButtonProps {
  /** What the button shows. */
  label: React.ReactNode;
  /** Its name, where what it shows is a drawing or does not say which app. */
  name?: string;
  title?: string;
  /** The list's name. */
  menuLabel: string;
  className?: string;
  /** The list. `close` closes it; the keyboard goes back to the button unless told that the press moves it on. */
  children: (close: (movesOn?: boolean) => void) => React.ReactNode;
}

export function MenuButton({ label, name, title, menuLabel, className = 'softn-frame-menu-btn', children }: MenuButtonProps): React.ReactElement {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback((movesOn = false) => {
    setOpen(false);
    if (!movesOn) triggerRef.current?.focus();
  }, []);

  /** What can be pressed: an item for another size of screen is in the list and not drawn. */
  const items = (): HTMLElement[] =>
    [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])].filter((item) => getComputedStyle(item).display !== 'none');

  useEffect(() => {
    if (!open) return undefined;
    // The whole list, where it opens at the foot of the screen, and not its first item only.
    ref.current?.querySelector('[role="menu"]')?.scrollIntoView?.({ block: 'nearest' });
    items()[0]?.focus({ preventScroll: true });
    const onDoc = (e: Event) => {
      const at = e.target as Node;
      // Safari does not focus a link or a button that is pressed, but what is around it that can be: that is no leaving.
      if (ref.current && !ref.current.contains(at) && !(e.type === 'focusin' && at.contains(ref.current))) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close();
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('focusin', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('focusin', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  const navigate = (event: React.KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const all = items();
    if (!all.length) return;
    event.preventDefault();
    const current = all.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1
      : event.key === 'ArrowDown' ? (current + 1) % all.length : (current - 1 + all.length) % all.length;
    all[next].focus();
  };

  return (
    <div className="softn-frame-menu" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={name}
        title={title}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {label}
      </button>
      {open && (
        <div className="softn-frame-menu-list" role="menu" aria-label={menuLabel} onKeyDown={navigate}>
          {children(close)}
        </div>
      )}
    </div>
  );
}

export type { ChangeWay };

/**
 * "Change it": the ways to change a copy of the app that is here. With no way, no button. A way is
 * an address where the copy is one of SoftN's own examples, and a press the host answers for the rest.
 */
export function ChangeMenu<Way extends ChangeWay>({ app, ways, onChange, onHere, hrefs, name, className }: {
  app: string;
  ways: readonly Way[];
  onChange?: (way: Way) => void;
  /** The host's own editor, over the app as it runs. */
  onHere?: () => void;
  hrefs?: Readonly<Partial<Record<Way, string>>>;
  name?: string;
  className?: string;
}): React.ReactElement | null {
  if (!ways.length && !onHere) return null;
  return (
    <MenuButton label="Change it" name={name} title={onHere ? 'Change this app' : 'Open a copy to change'} menuLabel={`Change ${app}`} className={className}>
      {(close) => (
        <>
          {ways.map((way) => {
            const words = <>{CHANGE_WAYS[way].label}<small>{CHANGE_WAYS[way].note}</small></>;
            return hrefs?.[way]
              ? <a key={way} role="menuitem" className="softn-frame-menu-item" href={hrefs[way]} onClick={() => close(true)}>{words}</a>
              : <button key={way} type="button" role="menuitem" className="softn-frame-menu-item" onClick={() => { close(); onChange?.(way); }}>{words}</button>;
          })}
          {onHere && (
            <button type="button" role="menuitem" className="softn-frame-menu-item" onClick={() => { close(); onHere(); }}>
              {CHANGE_HERE.label}<small>{CHANGE_HERE.note}</small>
            </button>
          )}
        </>
      )}
    </MenuButton>
  );
}
