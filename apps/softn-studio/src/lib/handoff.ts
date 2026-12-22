/**
 * Handing the project to the runtime or the publish page: Studio's
 * signature on the shared hand-off (@softn/editor-shared, which explains
 * why the outcome is a link for the person to click and never a
 * `window.open`). Studio builds the bundle from its files first; a build
 * that fails is a message, not a navigation.
 */

import { prepareHandoff as prepare, destinationLabel, handoffBase as base, type HandoffDestination, type HandoffOutcome, type PrepareHandoffOptions } from '@softn/editor-shared/handoff';
import { stageBundleHandoff } from '@softn/bundle-format/handoff';
import { useWorkspaceStore } from '../stores';
import { buildRunnableBundle } from './exportBundle';
import { RUNTIME_URL, SITE_URL } from './siteUrls';
import type { VFSFile } from '../types/studio';

export type { HandoffDestination, HandoffOutcome, ReadyHandoff } from '@softn/editor-shared/handoff';
export { destinationLabel };

const BASES = { runtime: RUNTIME_URL, site: SITE_URL };

/** The receiving page's base address for a destination. */
export function handoffBase(to: HandoffDestination): string {
  return base(to, BASES);
}

/**
 * Build the bundle and stage it for `to`. Resolves with the address to open
 * once staged, or with why it could not be. Nothing here navigates.
 */
export function prepareHandoff(
  to: HandoffDestination,
  files: Map<string, VFSFile>,
  projectName: string,
  deps: Pick<PrepareHandoffOptions, 'stage' | 'sameOrigin'> & { build?: (files: Map<string, VFSFile>) => Uint8Array | Promise<Uint8Array> } = {},
): Promise<HandoffOutcome> {
  const { build, ...rest } = deps;
  // The app this one was made from goes with it: the publish page credits it.
  const remixOf = useWorkspaceStore.getState().remixOf ?? undefined;
  return prepare({
    to, bundle: () => (build ?? buildRunnableBundle)(files), name: projectName, source: 'studio', bases: BASES,
    ...(remixOf ? { stage: (bytes, label, from, destination) => stageBundleHandoff(bytes, label, from, destination, undefined, { remixOf }) } : {}),
    ...rest,
  });
}
