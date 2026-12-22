import { create } from 'zustand';

/**
 * What the service worker and the browser have said about Agent on this
 * device. PWAPrompt hears it; the status bar and the start page show it, in
 * their own flow, where it covers nothing.
 */
export const useInstalled = create<{
  /** Agent's own files are kept here: it opens and edits with no connection. */
  offline: boolean;
  /** What was just kept here as well, for as long as it is news. */
  news: string | null;
  /** Installs Agent as an app of its own, while the browser offers that. */
  install: (() => void) | null;
}>(() => ({ offline: false, news: null, install: null }));
