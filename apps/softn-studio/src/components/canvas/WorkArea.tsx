import React, { useEffect, useRef, useState } from 'react';

/** Neither the code nor the preview is made narrower than this. */
const LEAST = 380;
const DIVIDER = 9;
/** The window from which the two are side by side; under it, one of them is shown at a time. */
const WIDE_WINDOW = 1200;
const SHARE_KEY = 'softn.studio.codeShare.v1';

/** Whether `host` has room for the code and the preview side by side. */
export function useRoomForBoth(host: React.RefObject<HTMLElement>): boolean {
  const [room, setRoom] = useState(false);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const measure = () => setRoom(window.innerWidth >= WIDE_WINDOW && element.clientWidth >= 2 * LEAST + DIVIDER);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [host]);
  return room;
}

function readShare(): number {
  try {
    const share = Number(window.sessionStorage.getItem(SHARE_KEY));
    return share > 0 && share < 100 ? share : 50;
  } catch {
    return 50;
  }
}

/**
 * The file and the preview: one of them, or both with a divider between them.
 *
 * The preview keeps its place in the page whether it is beside the file, alone
 * or hidden behind it, so the running app is the same one throughout. The
 * divider is dragged, or moved with the arrow keys when it has the keyboard
 * (Home and End for the ends, a double click for halves).
 */
export function WorkArea({ file, preview, showPreview }: { file: React.ReactNode; preview: React.ReactNode; showPreview: boolean }): React.ReactElement {
  const area = useRef<HTMLDivElement>(null);
  const [share, setShareState] = useState(readShare);
  const both = file !== null && showPreview;

  const setShare = (wanted: number) => {
    const width = area.current?.clientWidth ?? 0;
    const least = width > 0 ? (LEAST / width) * 100 : 0;
    const most = width > 0 ? ((width - LEAST - DIVIDER) / width) * 100 : 100;
    const next = Math.round(Math.min(Math.max(wanted, least), Math.max(least, most)) * 10) / 10;
    setShareState(next);
    try {
      window.sessionStorage.setItem(SHARE_KEY, String(next));
    } catch {
      // Storage can be blocked; the width then lasts as long as the canvas.
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 10 : 2;
    const to = event.key === 'ArrowLeft' ? share - step : event.key === 'ArrowRight' ? share + step : event.key === 'Home' ? 0 : event.key === 'End' ? 100 : null;
    if (to === null) return;
    event.preventDefault();
    setShare(to);
  };

  return (
    <div ref={area} className="st-work" data-both={both || undefined}>
      {file !== null && (
        <div key="file" className="st-work-file" style={both ? { flexBasis: `${share}%` } : undefined}>{file}</div>
      )}
      {both && (
        <div
          key="divider"
          className="st-work-divider"
          role="separator"
          aria-orientation="vertical"
          aria-label="Width of the code"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share)}
          aria-valuetext={`${Math.round(share)} percent`}
          tabIndex={0}
          title="Drag to share the width"
          onKeyDown={onKeyDown}
          onDoubleClick={() => setShare(50)}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId) || !area.current) return;
            const box = area.current.getBoundingClientRect();
            setShare(((event.clientX - box.left) / box.width) * 100);
          }}
        />
      )}
      <div key="preview" className="st-work-preview" style={showPreview ? undefined : { display: 'none' }}>{preview}</div>
    </div>
  );
}
