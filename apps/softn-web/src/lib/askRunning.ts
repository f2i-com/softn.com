/** Asks the running apps of ./runningApps. Apart from it, since every app says it runs and few are ever asked. */
import { CHANNEL, here, running, saveHere, type Said } from './runningApps';

/** An app that is stuck in its own script answers nothing. */
const SAVE_WAIT_MS = 15_000;
/** The other tabs say at once whether they run it. One the browser has put to sleep says nothing, and has nothing under way. */
const HEAR_WAIT_MS = 300;

/** The other tabs that run it: done once each of them has saved, where they are to, with whether there are any. */
function askElsewhere(origin: string, save: boolean): { done: Promise<boolean>; end: () => void } {
  if (typeof BroadcastChannel === 'undefined') return { done: Promise.resolve(false), end: () => {} };
  const channel = new BroadcastChannel(CHANNEL);
  const ask = Math.random().toString(36).slice(2);
  const saving = new Set<string>();
  let heard = false, any = false;
  const done = new Promise<boolean>((resolve, reject) => {
    const settle = (): void => {
      if (heard && saving.size === 0) resolve(any);
    };
    setTimeout(() => { heard = true; settle(); }, HEAR_WAIT_MS);
    channel.onmessage = ({ data }: MessageEvent<Said>) => {
      if (!data || !('answer' in data) || data.answer !== ask || data.from === here) return;
      any = true;
      if (data.state === 'saving') saving.add(data.from);
      else if (data.state === 'failed') reject(new Error(`It is open in another tab, which could not save it. ${data.why ?? ''}`.trim()));
      else {
        saving.delete(data.from);
        settle();
      }
    };
  });
  channel.postMessage({ ask, origin, save } satisfies Said);
  return { done, end: () => channel.close() };
}

/** Whether an app is open, here or in another tab. */
export async function isRunning(origin: string): Promise<boolean> {
  if (running.has(origin)) return true;
  const elsewhere = askElsewhere(origin, false);
  try {
    return await elsewhere.done;
  } finally {
    elsewhere.end();
  }
}

/** Has every open copy of an app save what it has, here and in the other tabs. Rejects when one cannot, with why. */
export async function saveRunning(origin: string, wait = SAVE_WAIT_MS): Promise<void> {
  const elsewhere = askElsewhere(origin, true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('It is busy and has not answered.')), wait);
  });
  try {
    await Promise.race([Promise.all([saveHere(origin), elsewhere.done]), late]);
  } finally {
    clearTimeout(timer);
    elsewhere.end();
  }
}
