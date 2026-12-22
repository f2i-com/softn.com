/**
 * The controls Agent's editor and Builder's share that are more than a class
 * (workbench.css has their looks, and the rest of what is shared).
 */

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

/** The files that say what the app is and what it may use. Both editors keep them in one closed group, by this name. */
export const SETTINGS_FILES: readonly string[] = ['manifest.json', 'permission.json'];
export const SETTINGS_GROUP = 'Settings files';

/** The app is running: a dot in the one colour kept for that, and the word. */
export function Running({ children = 'Running', ...rest }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span {...rest} className="wb-running">{children}</span>;
}

/** Puts a panel away to its edge, which the arrows point at; in a sheet over the page it is a cross. */
export function HideButton({ panel, to = 'left', onHide }: { panel: string; to?: 'left' | 'right'; onHide: () => void }) {
  return (
    <button type="button" className="wb-icon" onClick={onHide} title={`Hide the ${panel} panel`} aria-label={`Hide ${panel} panel`}>
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
        style={to === 'right' ? { transform: 'scaleX(-1)' } : undefined} aria-hidden="true">
        <path className="wb-hide-aside" d="M6 2 2.5 6 6 10M10 2 6.5 6 10 10" />
        <path className="wb-hide-sheet" d="m2 2 8 8M10 2l-8 8" />
      </svg>
    </button>
  );
}

export interface MenuAction {
  id: string;
  label: string;
  icon: React.ReactNode;
  /** The keys that do the same. */
  keys?: string;
  title?: string;
  /** A rule above it: the start of another group. */
  group?: boolean;
  /** Only in a toolbar this short; always, when not given. */
  when?: 'short' | 'phone' | 'keyboard';
  /** Why it cannot be chosen now. It is still in the menu, and says this. */
  disabled?: string | null;
  onSelect: () => void;
}

interface ActionMenuProps {
  /** What the button says to a screen reader, and names the menu. */
  label: string;
  /** Which edge of the button the menu hangs from. */
  align: 'start' | 'end';
  className: string;
  title?: string;
  items: MenuAction[];
  /** What the button shows. */
  children: React.ReactNode;
}

/**
 * A button and the menu it opens: Builder's "..." and both editors' "+ Add"
 * over the files. Each item is a drawing and a word.
 *
 * It is a menu in the ARIA sense: the focus goes to its first item, the arrow
 * keys, Home and End move between the items, a letter goes to the next item
 * that starts with it, Escape and Tab close it and give the focus back to the
 * button, and a press outside closes it. The focus is on the button again
 * before a choice is acted on, so a dialog that the choice opens gives it
 * back there.
 *
 * An item with `when` is in the menu only where the toolbar is too short to
 * show it as a button (Builder's builder.css): the menu asks what is drawn, so
 * the arrows step over one that is not.
 */
export function ActionMenu({ label, align, className, title, items, children }: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const group = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const shown = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    .filter((item) => getComputedStyle(item).display !== 'none');

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  useLayoutEffect(() => {
    if (open) shown()[0]?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const at = event.target as Node;
      // Safari does not focus a link or a button that is pressed, but what is around it that can be: that is no leaving.
      if (!group.current?.contains(at) && !(event.type === 'focusin' && at.contains(group.current))) setOpen(false);
    };
    // On the window, which hears a key before the document does: a sheet or a dialog the menu is in
    // closes on Escape by a listener there, and one press closed both.
    const leave = (event: KeyboardEvent) => {
      if ((event.key !== 'Escape' && event.key !== 'Tab') || !group.current?.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('keydown', leave, true);
    return () => {
      window.removeEventListener('keydown', leave, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  }, [open]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!open) return;
    // The panel or the page the menu hangs over has keys of its own: none of these are for it.
    event.stopPropagation();
    const list = shown();
    const at = list.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    if (event.key === 'ArrowDown') next = list[(at + 1) % list.length];
    else if (event.key === 'ArrowUp') next = list[(at - 1 + list.length) % list.length];
    else if (event.key === 'Home') next = list[0];
    else if (event.key === 'End') next = list[list.length - 1];
    else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const letter = event.key.toLowerCase();
      next = [...list.slice(at + 1), ...list.slice(0, at + 1)]
        .find((item) => item.querySelector('.wb-menu-label')?.textContent?.toLowerCase().startsWith(letter));
    }
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <div ref={group} className="wb-menu-group" onKeyDown={onKeyDown}>
      <button type="button" ref={button} className={className} aria-label={label} title={title}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        {children}
      </button>
      {open && (
        <div ref={menu} id={id} className="wb-menu" role="menu" aria-label={label} data-align={align}>
          {items.map((item) => (
            <React.Fragment key={item.id}>
              {item.group && <div className="wb-menu-rule" role="separator" />}
              <button type="button" role="menuitem" tabIndex={-1} className="wb-menu-item" data-action={item.id}
                data-when={item.when} title={item.disabled ?? item.title} aria-disabled={item.disabled ? true : undefined}
                onClick={() => { if (item.disabled) return; close(); item.onSelect(); }}>
                {item.icon}
                <span className="wb-menu-label">{item.label}</span>
                {item.keys && <span className="wb-kbd" aria-hidden="true">{item.keys}</span>}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

/** "+ Add", in the head of the Files panel. */
export function AddMenu({ label = 'Add to the project', items }: { label?: string; items: MenuAction[] }) {
  return (
    <ActionMenu label={label} className="wb-tool" align="end" items={items}>
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" /></svg>
      Add
    </ActionMenu>
  );
}
