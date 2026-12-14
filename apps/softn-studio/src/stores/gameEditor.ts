import { createStore } from 'zustand/vanilla';

/** The scene editor covers Studio's live preview. Suspend that worker while
 * editing so only one game draws or handles timers, audio and input. */
export const gameEditorOpen = createStore<boolean>(() => false);
