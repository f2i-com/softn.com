import { fitImage } from '@softn/bundle-format/publish';
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ApiError } from '../../lib/api';
import type { Inspection } from '../../lib/inspectBundle';
import { onDroppedBundles, takeDroppedBundles } from '../../lib/dropped';
import { createSelectionController, type SelectionController, type SelectionItem, type SelectionState } from '../../lib/selection';

/** Where the author's name is remembered between publishes. */
export const AUTHOR_KEY = 'softn.site.author';

export interface CategoriesStatus {
  /** Why the categories request failed, when it did; the page still renders. */
  categoriesError: string | null;
  onRetryCategories: () => void;
}

export function errorText(err: unknown): string {
  if (err instanceof ApiError && err.retryAfter) return `${err.message} Try again in about ${Math.ceil(err.retryAfter / 60)} minutes.`;
  return err instanceof Error ? err.message : String(err);
}

/**
 * The chosen bundle(s) as one versioned object — see lib/selection.ts for
 * why the File and its inspection are never two states. One controller per
 * mounted page; React reads its snapshot.
 */
export function useSelection(): [SelectionState, SelectionController] {
  const ref = useRef<SelectionController | null>(null);
  if (!ref.current) ref.current = createSelectionController();
  const controller = ref.current;
  const state = useSyncExternalStore(controller.subscribe, controller.state, controller.state);
  return [state, controller];
}

/** The one item of a single-file selection, or null while there is none or a batch is chosen. */
export function singleItem(state: SelectionState): SelectionItem | null {
  return state.mode === 'single' ? state.items[0] : null;
}

/**
 * Bundles dropped on another page of the site were stashed for this one; a
 * drop beside the zone while this page is up is stashed the same way. `take`
 * gets them on mount and on every later stash, and should be stable.
 */
export function useDroppedBundles(take: (files: File[]) => void): void {
  useEffect(() => {
    const takeStashed = () => {
      const dropped = takeDroppedBundles();
      if (dropped.length > 0) take(dropped);
    };
    takeStashed();
    return onDroppedBundles(takeStashed);
  }, [take]);
}

/**
 * What the directory will refuse and what will make the listing worse,
 * while the file is still the author's to fix. Errors keep the submit
 * button off; warnings only say so. `said` is the problem the drop area
 * already shows: a report with nothing else in it is not worth a second box.
 */
export function PrepublishReport({ info, said }: { info: Inspection | null; said?: string }): React.ReactElement | null {
  if (!info) return null;
  const lines = info.report;
  if (lines.every((line) => line.text === said)) return null;
  const errors = lines.filter((l) => l.level === 'error').length;
  const notes = lines.length - errors;
  return (
    <section className="prepublish" aria-label="Pre-publish report">
      <p className="prepublish-head">
        {errors > 0 ? `${errors} thing${errors === 1 ? '' : 's'} to fix first` : 'Before you publish'}
        {notes > 0 && ` · ${notes} ${notes === 1 ? 'note' : 'notes'}`}
      </p>
      <ul className="prepublish-list">
        {lines.map((line, i) => (
          <li key={i} className={`prepublish-${line.level}`}>
            {line.text}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The chosen screenshot, fitted, or null with `say` told why not. A file
 * that is not the image its name and type claim makes the decode throw, and
 * nothing was listening: choosing it did nothing, with no word why.
 */
async function fitChosenImage(f: File, say: (problem: string) => void): Promise<Blob | null> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) {
    say('A thumbnail is a PNG, JPEG, WebP or GIF.');
    return null;
  }
  try {
    return await fitImage(f);
  } catch {
    say(`${f.name} could not be read as a picture. Choose a PNG, JPEG, WebP or GIF that opens in this browser.`);
    return null;
  }
}

export interface ChosenThumbnail {
  blob: Blob;
  /** An object URL of the blob, for the preview; revoked when it is replaced. */
  url: string;
}

/**
 * The screenshot chosen for the card, fitted in this browser. `take` fits a
 * picked file and replaces the one before it; a file that is not a picture
 * is reported through `say` and leaves the selection empty. `keep` has a
 * picture as it is, for one that is already as the directory takes them.
 * `clear` lets it go.
 */
export function useThumbnail(say: (problem: string) => void): {
  thumb: ChosenThumbnail | null;
  preparing: boolean;
  take: (f: File) => Promise<void>;
  keep: (picture: Blob) => void;
  clear: () => void;
} {
  const [thumb, setThumb] = useState<ChosenThumbnail | null>(null);
  const [preparing, setPreparing] = useState(false);
  const activeUrlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const reqIdRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, []);
  const clear = useCallback(() => {
    reqIdRef.current++;
    setPreparing(false);
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
      activeUrlRef.current = null;
    }
    setThumb(null);
  }, []);
  const keep = useCallback(
    (picture: Blob) => {
      clear();
      const url = URL.createObjectURL(picture);
      activeUrlRef.current = url;
      setThumb({ blob: picture, url });
    },
    [clear],
  );
  const take = async (f: File) => {
    clear(); // A failed replacement must not silently attach the previous picture.
    const reqId = reqIdRef.current;
    setPreparing(true);
    const blob = await fitChosenImage(f, problem => {
      if (mountedRef.current && reqId === reqIdRef.current) say(problem);
    });
    if (mountedRef.current && reqId === reqIdRef.current) setPreparing(false);
    if (!blob || !mountedRef.current || reqId !== reqIdRef.current) return;
    keep(blob);
  };
  return { thumb, preparing, take, keep, clear };
}
