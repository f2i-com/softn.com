/**
 * The mark beside a build's data while another build's is copied into it (./carryData), and what
 * is done where one was left. Apart from the copying itself, which is loaded when it is needed:
 * this is read each time Runtime starts and each time an app is opened.
 */
import { keysWithPrefix } from './appCacheStorage';

const MARK = 'softn-web:carrying:';

/** What the mark says: being written; all there, and the app itself is being saved; or being cleared after it was cut short. */
export interface CarryMark {
  id: string;
  state: 'writing' | 'there' | 'clearing';
}

export const setMark = (origin: string, value: CarryMark): void => localStorage.setItem(MARK + origin, JSON.stringify(value));
export const dropMark = (origin: string): void => localStorage.removeItem(MARK + origin);

export function readMark(origin: string): CarryMark | null {
  let kept: string | null;
  // Where the browser refuses all site data no copy was ever begun: the mark is written before anything.
  try { kept = localStorage.getItem(MARK + origin); } catch { return null; }
  if (kept === null) return null;
  try {
    const { id, state } = JSON.parse(kept) as Partial<CarryMark>;
    return { id: String(id), state: state === 'there' ? state : 'writing' };
  } catch {
    // Not readable as one, but there: what it stands beside is not to be trusted.
    return { id: '', state: 'writing' };
  }
}

/** The builds that were being written to when it was cut short. */
export function interruptedCarries(): string[] {
  try {
    return keysWithPrefix(MARK).map((key) => key.slice(MARK.length));
  } catch {
    return [];
  }
}

/** Clears what a copy cut short left in a build, as `clearInterruptedCarry` has it. Nothing to do for almost every build. */
export async function recoverInterruptedCarry(origin: string, saved: () => Promise<boolean>): Promise<boolean> {
  return readMark(origin) !== null && (await import('./carryData')).clearInterruptedCarry(origin, saved);
}
