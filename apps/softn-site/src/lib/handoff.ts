/**
 * Receiving a bundle handed over by Builder or Studio (audit SN-01), from the
 * shared bundle contract (@softn/bundle-format). The site receives at the
 * `publish` destination, so these are the contract's functions with that
 * destination filled in; the IndexedDB database, store, record shape and
 * claim rules are the contract's, and a bundle staged for the runtime is
 * refused here exactly as before.
 */
import {
  describeHandoffFailure as describeFailure,
  handoffIdFrom as idFrom,
  handoffUrl,
  sameOriginTarget,
  stageBundleHandoff,
  takeBundleHandoff as take,
  type HandoffFailure,
  type HandoffResult,
} from '@softn/bundle-format/handoff';
import { readPlayerFile } from '../../../shared/playerFile';

/** Hand a chosen file to the local player. Never put its bytes or name in the URL. */
export async function playerFileUrl(file: File, target: string): Promise<string> {
  if (!sameOriginTarget(target)) throw new Error('Open Runtime and choose the file there.');
  const bytes = await readPlayerFile(file);
  const staged = await stageBundleHandoff(bytes, file.name, 'site', 'runtime');
  if (!staged) throw new Error('The browser could not save a temporary copy. Open Runtime and choose the file there.');
  return handoffUrl(target, 'runtime', staged.id);
}

export {
  HANDOFF_DB,
  HANDOFF_STORE,
  HANDOFF_TTL_MS,
  HANDOFF_PARAM,
  resetHandoffClaims,
} from '@softn/bundle-format/handoff';
export type { HandoffFailure, HandoffResult, HandoffSource } from '@softn/bundle-format/handoff';

/** Claim the hand-off `id` for the publish page: once, and only if it was staged for it. */
export function takeBundleHandoff(id: string | null, now = Date.now()): Promise<HandoffResult> {
  return take(id, 'publish', now);
}

/** Whether this page was opened for a hand-off (`?from=handoff`), and the id it names. */
export function handoffIdFrom(search = window.location.search): { opened: boolean; id: string | null } {
  return idFrom(search, 'publish');
}

export function openedForHandoff(search = window.location.search): boolean {
  return handoffIdFrom(search).opened;
}

export function describeHandoffFailure(reason: HandoffFailure): string {
  return describeFailure(reason, 'publish');
}
