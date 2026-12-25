/**
 * Keeps the recovery copy as the project changes (utils/recoveryCopy.ts).
 *
 * A moment after the last change, not at each one: a property typed into is
 * a change at every key. And at once when the page is hidden or left, which
 * is the last a page hears before a tab is closed or a phone puts the
 * browser away. Nothing is written a second time for a revision already
 * kept.
 *
 * A project that has just been opened or started is kept as well, at once and
 * without the mark of unsaved work (utils/recoveryCopy.ts): a reload before
 * the first change ended on "What do you want to build?", with no sign of the
 * app that was open. So is one whose work is undone back to what it was kept
 * as. Such a copy holds nothing that is nowhere else, and is never written
 * over another tab's copy of unsaved work: whose the stored copy is, is read
 * from the store. Whether the project is unsaved is asked once the canvas is
 * in its file, which is where the copy is taken from.
 *
 * How it went is in stores/deviceCopyStore.ts, for the words beside the
 * project's name. Two things are said besides, each once: that the copy of
 * unsaved work could not be kept (the store is full, or the browser will not
 * let a page use it), and that another tab has just kept its own work in
 * place of this tab's.
 */

import { useEffect, useRef } from 'react';
import { useProjectStore } from '../stores/projectStore';
import { setDeviceCopyWriter, useDeviceCopyStore, type DeviceCopy } from '../stores/deviceCopyStore';
import { useNotificationStore } from '../stores/notificationStore';
import { SESSION_STORAGE_KEY, forgetReplacedSession, opensOverWork, setAsideWords, type ViewMode } from '../utils/openProject';
import { SESSION_ASSETS_HEAD_KEY, SESSION_ASSETS_KEY } from '../utils/storedAssets';
import { RECOVERY_OWNER_KEY, TAB_ID, recoveryOf, writeRecoveryCopy } from '../utils/recoveryCopy';
import { persistedRevision } from '../utils/saveProject';
import { flushCanvasToActiveFile } from '../utils/buildProjectBundle';
import { readLocalStorage } from '../utils/safeStorage';
import { readTabVisit } from '../utils/studioLink';

/** How long after the last change the copy is written. */
export const RECOVERY_DELAY_MS = 1500;

export const RECOVERY_FAILED = 'Your changes are not saved on this device: this browser’s storage is full or blocked. Download the .softn file to keep them.';
/**
 * A link opened this project over unsaved work that could not be set aside, so this project's copy
 * is not kept over it. A file of this project leaves that work where it is.
 */
export const recoveryHeld = (name: string, reason: 'recovery' | 'room'): string =>
  reason === 'recovery'
    ? `Your changes here are not saved on this device: it still keeps your work on ${name}, and other work that was put aside. Download the .softn file to keep them, or make room: Recovery, in the Download window, has the work that was put aside.`
    : `Your changes here are not saved on this device: it still keeps your work on ${name}, and has no room for both. Download the .softn file to keep them.`;
export const RECOVERY_TAKEN =
  'Another Builder tab has just saved its project on this device, in place of this one. Only one is kept: this one is saved again at your next change. Download the .softn file to be sure of both.';

/**
 * `open`: whether the work area shows a project, and not the choices for one.
 * The empty project under those is nobody's until it is changed.
 */
export function useRecoveryCopy(view: ViewMode, enabled = true, open = false): void {
  const viewRef = useRef(view);
  viewRef.current = view;
  const openRef = useRef(open);
  openRef.current = open;
  const opened = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    /** The last copy written, and what has become of it. */
    let kept: { projectId: string; revision: number; copy: DeviceCopy } | null = null;
    /** Whether the store holds this tab's copy of unsaved work, as far as this tab has heard. */
    let ownCopy = false;
    const say = (copy: DeviceCopy) => {
      if (useDeviceCopyStore.getState().copy !== copy) useDeviceCopyStore.setState({ copy });
    };
    let toldFailure = false;
    let toldTaken = false;
    let toldHeld = false;

    /**
     * Whether the copy does not have the project as it stands: unsaved work,
     * a project just opened, or work since undone that is still offered as
     * unsaved. Not after a save of this revision, which has stored its own
     * record. A visit from Agent that has changed nothing is Agent's to keep.
     */
    const due = (): boolean => {
      const project = useProjectStore.getState();
      if (kept !== null && kept.projectId === project.projectId && kept.revision === project.revision) return false;
      if (project.isDirty) return true;
      if (persistedRevision(project.projectId) >= project.revision) return false;
      return (ownCopy && kept?.projectId === project.projectId) || (openRef.current && readTabVisit() === null);
    };
    /** Whether the store holds unsaved work of another tab's, read from the store itself. */
    const holdsAnothers = (): boolean => {
      const raw = readLocalStorage(SESSION_STORAGE_KEY);
      const work = raw === null ? null : recoveryOf(raw);
      return work !== null && work.tab !== TAB_ID;
    };
    const write = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (!due()) return settle();
      // The canvas goes into its file first, as it does when the copy is
      // taken, and whether the project is unsaved is asked after that: the
      // flush is an edit when the canvas had moved, and the project is
      // judged again by it (utils/savedPoint.ts). Asked before, a project
      // redone to what was saved was written as unsaved work.
      try {
        flushCanvasToActiveFile();
      } catch {
        // Writing the copy puts the canvas into its file too, and reports what went wrong.
      }
      if (!due()) return settle();
      const unsaved = useProjectStore.getState().isDirty;
      // Another tab's write is heard a moment after it is made (`taken`,
      // below), so the store is asked whose copy it holds. Work this project
      // was opened over is not another tab's to it: it is set aside first.
      if (!unsaved && holdsAnothers() && !opensOverWork()) {
        ownCopy = false;
        say('none');
        return;
      }
      const outcome = writeRecoveryCopy({ view: viewRef.current, unsaved });
      if (outcome.kind === 'written') {
        kept = { projectId: outcome.projectId, revision: outcome.revision, copy: outcome.assets === 'kept' ? 'saved' : outcome.later ? 'saving' : 'partly' };
        ownCopy = unsaved;
        toldFailure = false;
        const written = kept;
        const without = () => {
          written.copy = 'partly';
          if (unsaved) return;
          // Come back to, it would be the app without its pictures, and this copy is the only thing gone.
          forgetReplacedSession();
          written.copy = 'failed';
        };
        if (outcome.assets === 'left-out' && !outcome.later) without();
        say(kept.copy);
        void outcome.later?.then((there) => {
          // A copy written since then speaks for itself.
          if (kept !== written) return;
          if (there) written.copy = 'saved';
          else without();
          if (timer === null) settle();
        });
        if (outcome.setAside !== undefined) {
          useNotificationStore.getState().addNotification({ type: 'info', message: setAsideWords(outcome.setAside), duration: 15000 });
        }
      } else if (outcome.kind === 'held') {
        // Nothing is kept of this project, and it is asked again at the next change.
        say(unsaved ? 'failed' : 'none');
        if (unsaved && !toldHeld) {
          toldHeld = true;
          useNotificationStore.getState().addNotification({ type: 'warning', message: recoveryHeld(outcome.keeping, outcome.reason), duration: 15000 });
        }
      } else {
        say(outcome.large ? 'large' : 'failed');
        // Nothing of a project just opened is lost by it: the words beside its name are enough.
        if (!unsaved || toldFailure) return;
        toldFailure = true;
        console.warn('[Builder] The recovery copy could not be written:', outcome.error);
        // Long enough to be read: it is said once.
        useNotificationStore.getState().addNotification({ type: 'error', message: RECOVERY_FAILED, duration: 15000 });
      }
    };
    /** There is nothing to write: this browser has the project, kept or saved, or there is none. */
    const settle = (): void => {
      const project = useProjectStore.getState();
      if (kept !== null && kept.projectId === project.projectId && kept.revision === project.revision) say(openRef.current || project.isDirty ? kept.copy : 'none');
      else say(persistedRevision(project.projectId) >= project.revision ? 'saved' : 'none');
    };
    const schedule = (): void => {
      if (timer !== null) clearTimeout(timer);
      if (openRef.current || useProjectStore.getState().isDirty) say('saving');
      // What was only just opened is not being worked on yet: there is nothing to wait for.
      timer = setTimeout(write, useProjectStore.getState().isDirty ? RECOVERY_DELAY_MS : 0);
    };

    const unsubscribe = useProjectStore.subscribe((state, before) => {
      if (state.revision === before.revision && state.projectId === before.projectId && state.isDirty === before.isDirty) return;
      if (due()) schedule();
      else if (timer === null) settle();
    });
    opened.current = () => {
      if (due()) schedule();
      else settle();
    };
    if (due()) schedule();
    setDeviceCopyWriter(() => {
      if (due()) write();
    });

    const hidden = (): void => {
      if (document.visibilityState === 'hidden') write();
    };
    window.addEventListener('pagehide', write);
    document.addEventListener('visibilitychange', hidden);

    // Another tab writing the copy is heard here as a change to the store.
    const taken = (event: StorageEvent): void => {
      // The store is heard changing only when another tab changes it: its copy
      // of unsaved work, its Save, its assets. Each is this tab's replaced.
      if (event.newValue === null) return;
      if (event.key === RECOVERY_OWNER_KEY) {
        try {
          if ((JSON.parse(event.newValue) as { tab?: unknown }).tab === TAB_ID) return;
        } catch {
          return;
        }
      } else if (event.key !== SESSION_STORAGE_KEY && event.key !== SESSION_ASSETS_KEY && event.key !== SESSION_ASSETS_HEAD_KEY) {
        return;
      }
      // What is in the store is no longer this tab's to write over unasked.
      if (event.key === SESSION_STORAGE_KEY || event.key === RECOVERY_OWNER_KEY) {
        ownCopy = false;
        // Not written over again for that: two tabs would go on taking the place from each other.
        if (kept !== null) {
          kept.copy = useProjectStore.getState().isDirty ? 'failed' : 'none';
          say(kept.copy);
        }
      }
      // Only a tab that had a copy of its own unsaved work has lost one.
      if (toldTaken || kept === null || !useProjectStore.getState().isDirty) return;
      toldTaken = true;
      useNotificationStore.getState().addNotification({ type: 'warning', message: RECOVERY_TAKEN, duration: 15000 });
    };
    window.addEventListener('storage', taken);

    return () => {
      if (timer !== null) clearTimeout(timer);
      setDeviceCopyWriter(null);
      opened.current = null;
      say('none');
      unsubscribe();
      window.removeEventListener('pagehide', write);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('storage', taken);
    };
  }, [enabled]);

  useEffect(() => {
    opened.current?.();
  }, [open]);
}
