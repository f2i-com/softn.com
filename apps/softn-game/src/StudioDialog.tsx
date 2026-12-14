import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import './dialogs.css';

export function StudioDialog({ title, children, cancel, actions, className = '' }: {
  title: string; children: ReactNode; cancel: () => void; actions?: ReactNode; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={'studio-dialog ' + className} aria-label={title}
    onCancel={e => { e.preventDefault(); cancel(); }}>
    <div className="bar"><h2>{title}</h2><div className="tools">{actions}
      <button className="icon" aria-label="Close dialog" onClick={cancel}><X/></button>
    </div></div>
    {children}
  </dialog>;
}
