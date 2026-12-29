/**
 * Who has an app's databases open: the person, in any number of tabs, or the one copy that is
 * started without its page to answer another app (./provider). Never both: what one of them saved
 * would be in the way of the other's next save, and data that was removed would come back.
 *
 * It is a lock of the browser's, so it is held over all tabs and let go of when a tab dies. The
 * person shares it with themselves, and with whatever copies, puts back or removes the app's data.
 * The copy without a page has it alone, and stops as soon as anybody else wants it. A page with no
 * locks (not served securely) starts no such copy.
 */
const CHANNEL = 'softn-web:app-wanted';
const lockOf = (origin: string): string => `softn-provider:${origin}`;
/** What an app still saves when it is closed is on its way for a moment. */
const CLOSING_MS = 1000;

function hold(origin: string, options: LockOptions): Promise<() => void> {
  return new Promise((held, reject) => {
    navigator.locks.request(lockOf(origin), options, () => new Promise<void>((over) => held(over))).catch(reject);
  });
}

/** Stops the copy without a page, and keeps any from starting until what this answers with is called. */
export async function withoutHidden(origin: string): Promise<() => void> {
  if (!navigator.locks) return () => {};
  const held = hold(origin, { mode: 'shared' });
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage(origin);
    channel.close();
  }
  return held;
}

/** Does something to an app's data that no copy without a page may be in the middle of. */
export async function undisturbed<T>(origins: readonly (string | undefined)[], work: () => Promise<T>): Promise<T> {
  const held = await Promise.all(origins.filter((origin): origin is string => Boolean(origin)).map(withoutHidden));
  try {
    return await work();
  } finally {
    for (const release of held) release();
  }
}

/** While the person has an app open. `ready` once it may read its data. Returns what ends that. */
export function whileOpen(origin: string, ready: () => void): () => void {
  let over = false;
  let release: (() => void) | undefined;
  void withoutHidden(origin).then((held) => {
    if (over) return held();
    release = held;
    ready();
  }, ready);
  return () => {
    over = true;
    if (release) setTimeout(release, CLOSING_MS);
  };
}

export interface HiddenHold {
  /** Whether somebody waits for it now. */
  awaited(): Promise<boolean>;
  release(): void;
}
/** For the copy without a page. Rejects when the app is open and stays so. `wanted`: somebody asks for the app from here on. */
export async function holdHidden(origin: string, wanted: () => void, wait = 3000): Promise<HiddenHold> {
  const release = await hold(origin, { mode: 'exclusive', signal: AbortSignal.timeout(wait) });
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  if (channel) channel.onmessage = ({ data }) => { if (data === origin) wanted(); };
  return {
    awaited: async () => ((await navigator.locks.query()).pending ?? []).some(({ name }) => name === lockOf(origin)),
    release() {
      channel?.close();
      release();
    },
  };
}
