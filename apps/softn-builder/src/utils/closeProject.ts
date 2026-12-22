/**
 * Closing the open project, and having it back.
 *
 * "Clear" emptied the workspace and the copy of it kept in this browser, and
 * where nothing was unsaved it asked nothing: one press beside New and Open,
 * and the project was gone. It is Close project now, and for the ten seconds
 * its notice is up the project is held here whole, as it was: the five
 * stores, with what an undo steps back through and the point the project is
 * unsaved from, and the records this browser kept of it.
 *
 * What the browser keeps of other work is not the open project's to take:
 * Recovery is left as it is, and so is a session a link opened this project
 * over (openProject.ts, forgetReplacedSession).
 */

import { useCanvasStore } from '../stores/canvasStore';
import { useFilesStore } from '../stores/filesStore';
import { useHistoryStore } from '../stores/historyStore';
import { useProjectStore } from '../stores/projectStore';
import { useSchemaStore } from '../stores/schemaStore';
import { flushCanvasToActiveFile } from './buildProjectBundle';
import { SESSION_STORAGE_KEY, forgetReplacedSession } from './openProject';
import { RECOVERY_OWNER_KEY } from './recoveryCopy';
import { readLocalStorage } from './safeStorage';
import { SESSION_ASSETS_HEAD_KEY, SESSION_ASSETS_KEY } from './storedAssets';
import { readTabVisit, writeTabVisit } from './studioLink';
import { startBlankProject } from './newProject';

const RECORDS = [SESSION_STORAGE_KEY, SESSION_ASSETS_KEY, SESSION_ASSETS_HEAD_KEY, RECOVERY_OWNER_KEY];

/** Close the open project. Returns how to put it back: it is given what draws the project again. */
export function closeOpenProject(): (draw: () => void) => void {
  // What the canvas holds and the page has not been given yet is in the project that comes back.
  flushCanvasToActiveFile();
  const held = {
    canvas: useCanvasStore.getState(),
    project: useProjectStore.getState(),
    history: useHistoryStore.getState(),
    schema: useSchemaStore.getState(),
    files: useFilesStore.getState(),
  };
  const records = RECORDS.map((key) => [key, readLocalStorage(key)] as const);
  const visit = readTabVisit();

  forgetReplacedSession();
  startBlankProject();

  return (draw) => {
    // A new generation, not the old one: what was started over the empty workspace is not for this project.
    const { workspaceGeneration } = useProjectStore.getState();
    useCanvasStore.setState(held.canvas, true);
    useSchemaStore.setState(held.schema, true);
    useFilesStore.setState(held.files, true);
    useProjectStore.setState({ ...held.project, workspaceGeneration: workspaceGeneration + 1 }, true);
    if (visit) writeTabVisit(visit);
    draw();
    // After the drawing, which clears the steps as it puts another page on the canvas (useActiveFileOnCanvas.ts).
    useHistoryStore.setState(held.history, true);
    // Unless another tab has kept its own work there since.
    if (readLocalStorage(SESSION_STORAGE_KEY) !== null) return;
    for (const [key, value] of records) {
      if (value === null) continue;
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // No room any more: the project's next change writes its copy again, and says when it cannot.
      }
    }
  };
}
