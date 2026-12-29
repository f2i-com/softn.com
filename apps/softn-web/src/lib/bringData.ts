/** What ./bringForward does once a person has an update to go on with. */
import { carryAppSync } from '@softn/core/web-host';
import { noteVersion, type CachedApp } from './appCache';
import { carryData, describeInventory, inventoryOf, schemasIn, type CarryResult } from './carryData';

/**
 * Copy what one build saved into another, in place of what the other holds (its bundle's sample
 * records). Whole or not at all (./carryData). The earlier build keeps its own, to go back to if
 * the update turns out wrong: that version, and the data as it was when this was done.
 */
export async function bringDataForward(from: CachedApp, to: CachedApp, signal?: AbortSignal): Promise<CarryResult> {
  const schemas = schemasIn(to.bundleData);
  const result = await carryData(from.origin ?? '', to.origin ?? '', {
    policy: 'update',
    signal,
    schemaOf: (database) => schemas.get(database),
    commit: () => noteVersion(to.id, { continuedFrom: { origin: from.origin!, version: from.version, at: Date.now() }, wentBackTo: undefined }),
  });
  // And the room it was in, so the update goes back to it as the older build did.
  if (result.ok) void carryAppSync(from.origin!, to.origin!, { move: false });
  return result;
}

/** What an update would go on with, and what it does to it, for the person to read before they say so. */
export async function whatWouldCome(from: CachedApp, to: CachedApp): Promise<string[]> {
  const found = await inventoryOf(from.origin!, 'update');
  const schemas = schemasIn(to.bundleData);
  const held = describeInventory(found);
  return [
    ...(held ? [`${held} ${/^1 /.test(held) && !/, | and /.test(held) ? 'comes' : 'come'} along.`] : []),
    ...found.databases.flatMap(({ name, schemaVersion = 1 }) => {
      const next = schemas.get(name);
      return next !== undefined && next > schemaVersion ? [`This version changes how ${name} is laid out. Your copy of it is changed when the app starts.`] : [];
    }),
  ];
}
