/**
 * Whether a web project's running app is shown beside its code.
 *
 * It is, from the width that has room for the files, the code and a phone's
 * width of app, until the person says otherwise with Live preview; what they
 * said is kept in this browser and goes for every project after. It was off
 * at every visit, so the first thing the Builder showed of an app was its
 * source.
 */

import { PANEL_WIDTHS } from '../hooks/usePanelsThatFit';
import { readLocalStorage } from './safeStorage';

export const LIVE_PREVIEW_KEY = 'softn.builder.live-preview.v1';
export const LIVE_PREVIEW_FROM = 1100;

/** What the person last chose, or null when they have not. */
export function livePreviewChoice(): boolean | null {
  const kept = readLocalStorage(LIVE_PREVIEW_KEY);
  return kept === 'on' ? true : kept === 'off' ? false : null;
}

export function livePreviewWanted(choice: boolean | null, width: number): boolean {
  return choice ?? width >= LIVE_PREVIEW_FROM;
}

/** The least the canvas or the code keeps beside the app running next to it: a phone's width. */
export const CANVAS_BESIDE_PREVIEW = 360;
/** The narrowest the pane of the running app is drawn (builder.css, .bl-split). */
export const PREVIEW_PANE_MIN = 300;

/** Whether a web project opened now has its running app beside its code, with Files open. */
export function runsBesideCode(width: number): boolean {
  return livePreviewWanted(livePreviewChoice(), width) && width - PANEL_WIDTHS.files - 24 >= CANVAS_BESIDE_PREVIEW + PREVIEW_PANE_MIN;
}

export function keepLivePreviewChoice(on: boolean): void {
  try {
    window.localStorage.setItem(LIVE_PREVIEW_KEY, on ? 'on' : 'off');
  } catch {
    // Storage is full or blocked: the choice holds for this visit.
  }
}
