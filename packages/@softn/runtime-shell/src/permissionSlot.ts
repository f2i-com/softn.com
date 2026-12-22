import { createContext } from 'react';

/**
 * A place in the host's own bar over the app (FrameBar's `permissionSlotRef`),
 * where there is one. While the question is up it holds the mark that says the
 * host is asking: an app can draw a row like the question in its own box, and
 * cannot draw in that bar. After "Not now" it holds the way back to the
 * question, in place of a strip that takes a row from the app.
 *
 * A context, because it comes and goes with the host's bar: handed down
 * through what draws the app, it had the app drawn again each time.
 */
export const PermissionSlot = createContext<Element | null>(null);
