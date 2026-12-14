import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Menu({ label, title, children, className = '', onOpen }: {
  label: ReactNode; children: ReactNode; title: string; className?: string; onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  function show() {
    onOpen?.();
    setOpen(true);
  }
  return <div ref={box} className={'menu ' + className} onKeyDown={e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const down = e.key === 'ArrowDown';
    if (!open) show();
    requestAnimationFrame(() => {
      const items = Array.from(options.current?.querySelectorAll<HTMLElement>('button:enabled,input,a[href]') ?? []);
      const index = items.indexOf(e.target as HTMLElement);
      if (items.length) items[(index + (down ? 1 : index === -1 ? 0 : -1) + items.length) % items.length].focus();
    });
  }}>
    <button ref={trigger} title={title} aria-label={title} aria-expanded={open} onClick={() => open ? setOpen(false) : show()}>{label}</button>
    {open && <div ref={options} className="options" onClick={e => {
      if (!(e.target as Element).closest('button,a')) return;
      setOpen(false);
      if (options.current?.contains(document.activeElement)) trigger.current?.focus();
    }}>{children}</div>}
  </div>;
}
