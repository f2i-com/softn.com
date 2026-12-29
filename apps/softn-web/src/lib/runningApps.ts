/**
 * The apps running in this browser, for who is about to read what they keep (./carryData).
 *
 * An app's databases are written to the browser's storage a moment after the app changes them.
 * Copied in that moment, the copy is of what was there before. So each running app says how it is
 * made to save all it has, and is asked to, in this tab and in the others (./askRunning).
 */

export const running = new Map<string, Set<() => Promise<unknown>>>();
export const CHANNEL = 'softn-web:save-now';

export type Said =
  | { ask: string; origin: string; save: boolean }
  | { answer: string; from: string; state: 'saving' | 'saved' | 'failed'; why?: string };

let listening: BroadcastChannel | null = null;
/** This tab, to the others. */
export const here = Math.random().toString(36).slice(2);

export const saveHere = (origin: string): Promise<unknown> => Promise.all([...(running.get(origin) ?? [])].map((saveNow) => saveNow()));
const said = (problem: unknown): string => (problem instanceof Error ? problem.message : String(problem));

/** Answers the other tabs. Up while an app runs here, so that a page with none can be put away whole by the browser. */
function listen(): void {
  if (running.size === 0) {
    listening?.close();
    listening = null;
    return;
  }
  if (listening || typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  listening = channel;
  channel.onmessage = ({ data }: MessageEvent<Said>) => {
    if (!data || !('ask' in data) || !running.has(data.origin)) return;
    const answer = (state: 'saving' | 'saved' | 'failed', why?: string): void => {
      try {
        channel.postMessage({ answer: data.ask, from: here, state, why } satisfies Said);
      } catch {
        // Closed since: the app has ended, and saved as it did.
      }
    };
    answer('saving');
    if (!data.save) answer('saved');
    else saveHere(data.origin).then(() => answer('saved'), (problem) => answer('failed', said(problem)));
  };
}

/** While an app runs: how it is made to save all it has. Returns what ends that. */
export function whileRunning(origin: string, saveNow: () => Promise<unknown>): () => void {
  let all = running.get(origin);
  if (!all) running.set(origin, (all = new Set()));
  all.add(saveNow);
  listen();
  return () => {
    all.delete(saveNow);
    if (all.size === 0 && running.get(origin) === all) running.delete(origin);
    listen();
  };
}
