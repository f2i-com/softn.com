import { createElement, useEffect, useState, type ComponentType } from 'react';

/** The parts below that the page has still to fetch. */
const waiting = new Set<() => Promise<unknown>>();

/**
 * A part of the editor that is a file of its own, fetched when it is first shown or once the page is quiet
 * (`prepareParts`), whichever is sooner. Once it is there it is drawn like any other: the wait is seen at most once.
 *
 * Not React.lazy, which keeps a failed download for good and throws it at the whole editor: a tab that could not be
 * fetched says so in its own place. It offers to load the editor again and not only the part, because Chrome and Edge
 * never ask the network again for a script that failed once; the project is saved when the page is left.
 */
export function laterPart<Props extends object>(name: string, load: () => Promise<ComponentType<Props>>, dialog = false) {
  let part: ComponentType<Props> | undefined;
  let coming: Promise<unknown> | undefined;
  const fetch = () => coming ??= load().then(loaded => {
    part = loaded;
    waiting.delete(fetch);
  }).catch(error => {
    // Ask the network again next time.
    coming = undefined;
    throw error;
  });
  waiting.add(fetch);

  return function LaterPart(props: Props) {
    const [state, setState] = useState<'coming' | 'here' | 'failed'>(part ? 'here' : 'coming');
    useEffect(() => {
      if (state !== 'coming') return;
      let shown = true;
      fetch().then(() => { if (shown) setState('here'); }, () => { if (shown) setState('failed'); });
      return () => { shown = false; };
    }, [state]);
    if (part) return createElement(part, props);
    const cancel = (props as { cancel?: () => void }).cancel;
    return <div className={dialog ? 'later-part over' : 'later-part'}>
      {state === 'failed' ? <div role="alert">
        {name} could not be loaded. Check your connection, then reload.
        <div className="actions">
          <button onClick={() => location.reload()}>Reload</button>
          {dialog && cancel && <button onClick={cancel}>Close</button>}
        </div>
      </div> : <span className="loading" role="status">Opening {name}…</span>}
    </div>;
  };
}

/** Fetch the parts that have not been shown yet, so that opening one is not a wait. Not without a connection, and no further than the first that fails: see above. */
export async function prepareParts() {
  if (!navigator.onLine) return;
  for (const fetch of [...waiting]) if (!await fetch().then(() => true, () => false)) return;
}
