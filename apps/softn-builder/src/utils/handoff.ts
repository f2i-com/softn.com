/**
 * Handing the project to the runtime or the publish page: Builder's
 * signature on the shared hand-off (@softn/editor-shared, which explains
 * why the outcome is a link for the person to click and never a
 * `window.open`). Builder stages bytes it already has; a desktop build is
 * told to export instead, because its files stay on the device.
 */

import { prepareHandoff as prepare, type HandoffDestination, type HandoffOutcome, type PrepareHandoffOptions } from '@softn/editor-shared/handoff';
import { stageBundleHandoff } from '@softn/bundle-format/handoff';
import { useProjectStore } from '../stores/projectStore';
import { RUNTIME_URL, SITE_URL } from './siteUrls';
import { isDesktop } from './desktop';

export type { HandoffDestination, HandoffOutcome, ReadyHandoff } from '@softn/editor-shared/handoff';

const BASES = { runtime: RUNTIME_URL, site: SITE_URL };

/** Stage `bytes` for `to`; resolve with the address to open, or why not. Nothing here navigates. */
export function prepareHandoff(
  to: HandoffDestination,
  bytes: Uint8Array,
  name: string,
  deps: Pick<PrepareHandoffOptions, 'stage' | 'sameOrigin'> = {},
): Promise<HandoffOutcome> {
  // An app this one was made from goes with it: the publish page says "Remix of" and links to it.
  const remixOf = useProjectStore.getState().remixOf ?? undefined;
  return prepare({
    to, bundle: bytes, name, source: 'builder', bases: BASES, desktop: isDesktop(),
    ...(remixOf ? { stage: (staged, label, from, destination) => stageBundleHandoff(staged, label, from, destination, undefined, { remixOf }) } : {}),
    ...deps,
  });
}
