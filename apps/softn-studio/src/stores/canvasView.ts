import { create } from 'zustand';
import { isNarratorInline } from '../lib/narratorInline';

/**
 * What the canvas shows: the running page, or the code of the file that is
 * open. Kept for this tab's session, as the rest of the canvas's view is.
 *
 * A page is shown either way, as `mode` says. Any other file is shown as what
 * it is, until Preview is pressed while it is open: `over` is that file, and
 * Code goes back to it. Choosing a file in a panel shows the file.
 */
export type CanvasViewMode = 'preview' | 'code';

interface CanvasView {
  mode: CanvasViewMode;
  over: string | null;
  show(mode: CanvasViewMode, over?: string | null): void;
  /** A file was chosen in a panel: it is what is shown, also when it was open already. */
  fileChosen(): void;
}

const MODE_KEY = 'softn.studio.canvasView.v1';
const OVER_KEY = 'softn.studio.previewOver.v1';

/** Inside Narrator the canvas always opens on the preview, and nothing is kept. */
function read(key: string): string | null {
  try {
    return isNarratorInline() ? null : window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function keep(mode: CanvasViewMode, over: string | null): void {
  if (isNarratorInline()) return;
  try {
    window.sessionStorage.setItem(MODE_KEY, mode);
    if (over === null) window.sessionStorage.removeItem(OVER_KEY);
    else window.sessionStorage.setItem(OVER_KEY, over);
  } catch {
    // Storage can be blocked; the choice then lasts as long as the page.
  }
}

export const useCanvasView = create<CanvasView>((set, get) => ({
  mode: read(MODE_KEY) === 'code' ? 'code' : 'preview',
  over: read(OVER_KEY),
  show: (mode, over = null) => {
    keep(mode, over);
    set({ mode, over });
  },
  fileChosen: () => {
    if (get().over !== null) get().show(get().mode);
  },
}));
