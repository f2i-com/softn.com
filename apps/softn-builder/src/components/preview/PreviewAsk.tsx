import React, { useEffect, useRef, useState } from 'react';
import { ASK_GUARD_MS, permissionAsk } from '@softn/bundle-format/capabilities';
import { AskWords } from '../AskWords';

/**
 * What the previewed app asks for, above it, in the words Runtime asks in
 * (`permissionAsk`) and with its two answers. The app runs meanwhile with all
 * of it off. Keyed by the declaration, so that another one is asked afresh.
 */
export function PreviewAsk({ appName, requested, declared, allowed, onAnswer }: {
  appName: string;
  requested: readonly string[];
  declared: unknown;
  allowed: boolean;
  onAnswer: (allow: boolean) => void;
}): React.ReactElement | null {
  const [later, setLater] = useState(false);
  const [guarded, setGuarded] = useState(true);
  const asking = !allowed && !later;
  // Allow is not to be had by a press that was on its way to something else.
  useEffect(() => {
    if (!asking) return;
    setGuarded(true);
    const timer = setTimeout(() => setGuarded(false), ASK_GUARD_MS);
    return () => clearTimeout(timer);
  }, [asking]);

  // The button that was pressed goes with the press: the keyboard stays in the strip.
  const strip = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    strip.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [allowed, later]);
  const press = (act: () => void) => () => {
    pressed.current = true;
    act();
  };

  if (requested.length === 0) return null;
  const { question, items } = permissionAsk(appName, requested, declared);
  // Marked as a host's question: until it is answered no app here holds the mouse (container, person-asked.ts).
  return (
    <div ref={strip} role="status" className="bl-ask" data-softn-consent={asking ? 'asking' : ''} data-preview-capabilities={allowed ? 'allowed' : 'withheld'}>
      {asking ? (
        <>
          <div className="bl-ask-words">
            <AskWords parts={question} />
            {items.length > 0 && <ul>{items.map((item, i) => <li key={requested[i]}><AskWords parts={item} /></li>)}</ul>}
          </div>
          <div className="bl-ask-answers">
            <button type="button" className="bl-btn bl-btn-sm" onClick={press(() => setLater(true))}>Not now</button>
            <button type="button" className="bl-btn bl-btn-sm" disabled={guarded} onClick={press(() => onAnswer(true))}>Allow</button>
          </div>
        </>
      ) : (
        <>
          <span className="bl-ask-words">{allowed ? 'Running with permissions on.' : 'Running with permissions off.'}</span>
          <button type="button" className="bl-link" onClick={press(() => { setLater(false); if (allowed) onAnswer(false); })}>
            {allowed ? 'Turn them off' : 'Review permissions'}
          </button>
        </>
      )}
    </div>
  );
}
