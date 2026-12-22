import { create } from 'zustand';

/** The file the last download saved, and what was left out of it, until the line that says so has been read. */
export interface Downloaded {
  name: string;
  note: string;
}

interface DownloadState {
  done: Downloaded | null;
  say(done: Downloaded): void;
  clear(): void;
}

/** One for the editor: a download is started from the bar, from the phone's menu, and from a save that failed. */
export const useDownloadStore = create<DownloadState>((set) => ({
  done: null,
  say: (done) => set({ done }),
  clear: () => set({ done: null }),
}));
