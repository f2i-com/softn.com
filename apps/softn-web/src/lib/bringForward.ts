/**
 * What an earlier build of an app saved, handed to the one that takes its place.
 *
 * A build's identity is the digest of its bytes (./appCacheIdentity), so an update starts with
 * nothing: the player's saved game is on the device, under a build nobody opens any more. Home
 * offers to bring it along while the update holds nothing of its own. A person who opens apps by
 * their address never came past Home in between, and the update's first start had its database
 * made and its save slot written: the offer was gone before it could be seen. So an update of an
 * app from the directory asks before it starts (openBundle, components/ContinueFrom).
 */

import { hasContainerIndexedDbData, holdsNothingOfItsOwn, type CachedApp } from './appCache';

// The bringing itself is loaded when somebody is asked about it: most opens are not an update.
type Bringing = typeof import('./bringData');
const bringing = (): Promise<Bringing> => import('./bringData');

const holdsData = async (origin: string): Promise<boolean> =>
  !holdsNothingOfItsOwn(origin) || (await hasContainerIndexedDbData(origin));

/**
 * The build this one could go on from: opened from the same address in the directory, which only
 * who published it there can replace, kept here before this one, and holding data of the
 * person's. The most recently used of them. None for a build that has data already, or whose
 * person chose to start afresh. An app's name is anybody's to use, so a file or a link that
 * bears the same one is not asked about here.
 */
export async function buildToContinueFrom(apps: readonly CachedApp[], app: CachedApp): Promise<CachedApp | null> {
  if (!app.origin || !app.directorySlug || app.startedAfresh || (await holdsData(app.origin))) return null;
  const earlier = apps
    .filter((a) => a.origin && a.origin !== app.origin && a.directorySlug === app.directorySlug && a.cachedAt < app.cachedAt)
    .sort((a, b) => b.lastOpened - a.lastOpened);
  for (const build of earlier) if (await holdsData(build.origin!)) return build;
  return null;
}

export const bringDataForward = async (...of: Parameters<Bringing['bringDataForward']>): ReturnType<Bringing['bringDataForward']> => (await bringing()).bringDataForward(...of);
export const whatWouldCome = async (...of: Parameters<Bringing['whatWouldCome']>): ReturnType<Bringing['whatWouldCome']> => (await bringing()).whatWouldCome(...of);

/** The version this one went on from, while it is still in the library. */
export const wentOnFrom = (apps: readonly CachedApp[], app: CachedApp | null | undefined): CachedApp | undefined =>
  app?.continuedFrom && apps.find(({ origin }) => origin === app.continuedFrom?.origin);
