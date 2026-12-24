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

import { carryAppSync } from '@softn/core/web-host';
import {
  captureAppStorageBackup,
  copyAppData,
  copyContainerIndexedDb,
  hasContainerIndexedDbData,
  holdsNothingOfItsOwn,
  removeAppDataAsync,
  restoreAppStorageBackup,
  type CachedApp,
  type DataTransferResult,
} from './appCache';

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

/**
 * Copy what one build saved into another, in place of what the other holds (its bundle's sample
 * records). Whole or not at all: where any of it cannot be copied, the other is as it was. The
 * earlier build keeps its own, to go back to if the update turns out wrong.
 */
export async function bringDataForward(from: string, to: string): Promise<DataTransferResult> {
  const backup = await captureAppStorageBackup(to);
  await removeAppDataAsync(to);
  const result = copyAppData(from, to);
  if (result.ok) {
    // A web container's databases, which are not in localStorage.
    try {
      await copyContainerIndexedDb(from, to);
    } catch (err) {
      result.ok = false;
      result.error = `Its databases could not be copied (${err instanceof Error ? err.message : String(err)}).`;
      await removeAppDataAsync(to);
    }
  }
  if (!result.ok) await restoreAppStorageBackup(backup);
  // And the room it was in, so the update goes back to it as the older build did.
  else void carryAppSync(from, to, { move: false });
  return result;
}
