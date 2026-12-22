/**
 * Where the open project is kept: this browser's copy of it, written as it
 * is worked on (hooks/useRecoveryCopy.ts), and the file on disk that Save
 * writes, when it has one. What the toolbar says beside the project's name
 * is read from here, and what is asked before another project takes its place.
 */

import { create } from 'zustand';
import { isHostedEditor } from '@softn/editor-shared/hostedEditor';

/**
 * `none`: nothing is kept, and nothing is lost by that: no project is open,
 * or it is as it was in the place it came from. `partly`: all but its
 * pictures and other files, for which there was no room. `large`: there is
 * more of it than a browser keeps for a page. `failed`: it could not be kept.
 */
export type DeviceCopy = 'none' | 'saving' | 'saved' | 'partly' | 'large' | 'failed';

interface DeviceCopyState {
  copy: DeviceCopy;
  /** The file on disk that Save writes. */
  file: string | null;
}

export const useDeviceCopyStore = create<DeviceCopyState>(() => ({ copy: 'none', file: null }));

let writer: (() => void) | null = null;

/** The one that writes the copy, while there is one. */
export function setDeviceCopyWriter(write: (() => void) | null): void {
  writer = write;
}

/** Write what is not in the copy yet, now. Whether this browser then has the project as it stands. */
export function keepOnDeviceNow(): boolean {
  writer?.();
  return useDeviceCopyStore.getState().copy === 'saved';
}

/**
 * Whether a changed file is marked as unsaved. Builder keeps what is typed as it is typed, so a mark
 * beside "Saved on this device" said the opposite of it: there is one only where nothing keeps the
 * change. What is not yet in the file on disk is said beside the project's name.
 */
export const useUnsavedMarks = (): boolean =>
  useDeviceCopyStore(({ copy }) => isHostedEditor() || copy === 'none' || copy === 'large' || copy === 'failed');

/** What is said beside the project's name. */
export function savedWords({ copy, file }: DeviceCopyState, dirty: boolean): string {
  if (copy === 'saving') return 'Saving…';
  if (copy === 'saved') return file && dirty ? `Saved on this device, not yet in ${file}` : 'Saved on this device';
  if (file && !dirty) return `Saved in ${file}`;
  if (copy === 'partly') return 'Saved on this device without its pictures';
  if (copy === 'large') return 'Too large to keep in this browser';
  return copy === 'failed' || dirty ? 'Not saved' : '';
}

/** The same, at length: what it means for the work. */
export function savedMeans({ copy, file }: DeviceCopyState, dirty: boolean): string {
  if (copy === 'partly') return 'This browser has no room for the pictures and other files of this project. Download the .softn file to keep all of it.';
  if (copy === 'large') return 'A browser keeps only a few megabytes for a page, and this project has more. Download the .softn file to keep your work.';
  if (copy === 'failed') return 'This browser could not keep a copy of this project. Download the .softn file to keep your work.';
  if (file && dirty) return `Your last changes are kept in this browser. Save to put them in ${file}.`;
  if (copy === 'none') return '';
  return 'Kept in this browser as you work. Download the .softn file to have a copy of your own.';
}

/** What is asked before the project makes way for another, or is closed, when it is in no file as it stands. */
export function replaceQuestion(name: string, how: 'replace' | 'close'): { message: string; title: string; confirmLabel: string } {
  const { file } = useDeviceCopyStore.getState();
  return {
    title: how === 'close' ? `Close ${name}?` : `Replace ${name}?`,
    message: file
      ? `${file} does not have your last changes. Save first to keep them.`
      : 'It is kept only in this browser, which holds one project at a time. To come back to it later, download the .softn file first.',
    confirmLabel: how === 'close' ? 'Close it' : 'Replace it',
  };
}
