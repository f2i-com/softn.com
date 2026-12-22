import React, { useCallback, useRef, useState } from 'react';
import { Popover } from './Controls';

/**
 * A button that opens a short list of links and buttons under it. Pressing one
 * closes the list; `close` in the children's hands says when, and gives focus
 * back to the button unless the press moves it somewhere better.
 */
export function MenuButton({
  label,
  name,
  menuLabel,
  align = 'left',
  className = '',
  buttonRef,
  children,
}: {
  label: React.ReactNode;
  /** The accessible name, where `label` is a drawing. */
  name?: string;
  menuLabel: string;
  align?: 'left' | 'right';
  className?: string;
  buttonRef?: React.RefObject<HTMLButtonElement>;
  children: (close: (keepFocus?: boolean) => void) => React.ReactNode;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const own = useRef<HTMLButtonElement>(null);
  const button = buttonRef ?? own;
  const dismiss = useCallback(() => setOpen(false), []);
  const close = (keepFocus = false) => {
    setOpen(false);
    if (!keepFocus) button.current?.focus();
  };
  return (
    <span className={`share ${className}`}>
      <button type="button" className="cta" ref={button} aria-label={name} aria-expanded={open} onClick={() => setOpen((shown) => !shown)}>
        {label}
      </button>
      <Popover open={open} onClose={dismiss} label={menuLabel} align={align} opener={button}>
        {children(close)}
      </Popover>
    </span>
  );
}
