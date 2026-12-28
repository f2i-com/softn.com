import { prepareParts } from './laterPart';

let loading: Promise<typeof import('./bundle')> | undefined;

/** Play and export carry the game SDK as text, most of a megabyte. Fetch it when it is
 * first wanted, so the editor itself opens without it. */
export function gameBuilder() {
  return loading ??= import('./bundle').catch(() => {
    // Ask the network again next time.
    loading = undefined;
    throw new Error('Game Studio could not load its exporter. Check your connection and try again.');
  });
}

/** Fetch it ahead of time. Whoever needs it reports a failure. */
export function prepareGameBuilder() {
  void gameBuilder().catch(() => {});
}

/** What Play needs first, then the tabs and dialogs that have not been opened. */
function prepareAll() {
  void gameBuilder().catch(() => {}).then(prepareParts);
}

/** Have it before Play is pressed, once the page has everything it shows. Returns how to call it off. */
export function prepareWhenIdle() {
  let called = () => {};
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return called;
  const wait = () => {
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(prepareAll);
      called = () => cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(prepareAll, 3000);
      called = () => window.clearTimeout(id);
    }
  };
  if (document.readyState === 'complete') wait();
  else window.addEventListener('load', wait, { once: true });
  return () => {
    window.removeEventListener('load', wait);
    called();
  };
}
