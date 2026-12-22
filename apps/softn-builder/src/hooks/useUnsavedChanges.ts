import { useEffect } from 'react';
import { useProjectStore } from '../stores/projectStore';
import { askDiscardUnsaved, isDesktop } from '../utils/desktop';
import { toast } from '../stores/notificationStore';
import { keepOnDeviceNow } from '../stores/deviceCopyStore';

/**
 * Asks before the page is left with work that would be gone. Work this browser
 * keeps is there on the next visit, and the toolbar says that it is kept: the
 * last of it is written here, and only what could not be kept is asked about.
 * The live store is read at that moment, with edits made in another panel.
 */
export function useUnsavedChanges(): void {
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!useProjectStore.getState().isDirty || keepOnDeviceNow()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let asking = false;
    if (isDesktop()) {
      void import('@tauri-apps/api/window')
        .then(async ({ getCurrentWindow }) => {
          if (disposed) return;
          const appWindow = getCurrentWindow();
          const stop = await appWindow.onCloseRequested(async (event) => {
            const { isDirty, projectId, revision } = useProjectStore.getState();
            if (!isDirty || disposed) return;
            event.preventDefault();
            if (asking) return;
            asking = true;
            try {
              // Asked by Rust in fixed words (src-tauri/src/files.rs): the page has no dialog permission.
              const discard = await askDiscardUnsaved();
              const current = useProjectStore.getState();
              // The answer is for the revision shown when the dialog opened.
              if (discard && !disposed && current.projectId === projectId && current.revision === revision) {
                await appWindow.destroy();
              }
            } catch {
              toast.error('Could not close the window. Your app is still open.');
            } finally {
              asking = false;
            }
          });
          if (disposed) stop(); else unlisten = stop;
        }).catch(() => toast.error('The desktop close guard could not start. Save your app before closing.'));
    }
    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, []);
}
