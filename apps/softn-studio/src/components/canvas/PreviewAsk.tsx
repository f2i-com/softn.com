import React, { useEffect, useRef, useState } from 'react';
import { ASK_GUARD_MS, permissionAsk, type AskPart } from '@softn/bundle-format/capabilities';

/** The question's words, and the app's own (its name, a site it names) each set apart from them. */
const words = (parts: readonly AskPart[]) => parts.map((part, i) => (typeof part === 'string' ? part : <bdi key={i}>{part.own}</bdi>));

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
    <div ref={strip} role="status" className="st-ask" data-softn-consent={asking ? 'asking' : ''} data-preview-capabilities={allowed ? 'allowed' : 'withheld'}>
      {asking ? <>
        <div className="st-ask-words">
          <p>{words(question)}</p>
          {items.length > 0 && <ul>{items.map((item, i) => <li key={requested[i]}>{words(item)}</li>)}</ul>}
        </div>
        <div className="st-ask-answers">
          <button type="button" className="st-btn st-btn-sm" onClick={press(() => setLater(true))}>Not now</button>
          <button type="button" className="st-btn st-btn-sm" disabled={guarded} onClick={press(() => onAnswer(true))}>Allow</button>
        </div>
      </> : <>
        <p className="st-ask-words">{allowed ? 'Running with permissions on.' : 'Running with permissions off.'}</p>
        <button type="button" className="st-link-btn" onClick={press(() => { setLater(false); if (allowed) onAnswer(false); })}>
          {allowed ? 'Turn them off' : 'Review permissions'}
        </button>
      </>}
    </div>
  );
}
