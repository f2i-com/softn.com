import React, { useEffect, useState } from 'react';
import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { useDownloadStore } from '../../stores/downloadStore';

/** Long enough for the one sentence; a line that also says what was left out has more to read. */
const SHOWN_MS = 6000;
const SHOWN_WITH_NOTE_MS = 12_000;

/**
 * What a download made, by the button that made it: the browser's own sign of
 * it is easily missed, and it does not say what the file is for. It goes by
 * itself, and waits while the pointer or the keyboard is in it. The place is
 * always there, empty between downloads, because a live region that arrives
 * together with its words is not always read out.
 */
export function DownloadDone({ className, onPublish }: { className: string; onPublish?: () => void }): React.ReactElement {
  const done = useDownloadStore((state) => state.done);
  const clear = useDownloadStore((state) => state.clear);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!done || held) return;
    const timer = setTimeout(clear, done.note ? SHOWN_WITH_NOTE_MS : SHOWN_MS);
    return () => clearTimeout(timer);
  }, [done, held, clear]);
  // Leaving the editor takes the line with it: it is not said again on the way back.
  useEffect(() => clear, [clear]);

  return (
    <div
      role="status"
      className={done ? className : undefined}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      {done && (
        <p className="st-downloaded">
          Downloaded <strong>{done.name}</strong>.{' '}
          {done.note || (isHostedEditor() ? '' : 'Open it in Runtime or send it to someone.')}
          {onPublish && <> <button type="button" className="st-link-btn" onClick={() => { setHeld(false); clear(); onPublish(); }}>Publish</button></>}
        </p>
      )}
    </div>
  );
}
