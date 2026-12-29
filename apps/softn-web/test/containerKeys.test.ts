/** @vitest-environment jsdom */
/**
 * A game first published as a `.ui` app and then as a web container: the update brings the
 * person's saves forward, and the container looks for them under names of its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { carryData } from '../src/lib/carryData';
import { containerStoragePrefix, handKeysToContainer, localStorePrefix } from '../src/lib/appCacheStorage';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

const inContainer = (origin: string, key: string) => localStorage.getItem(`${containerStoragePrefix(origin)}ls:${key}`);

describe('keys kept before the app was a web container', () => {
  it('reach the container of the build they were brought forward to, and the older build keeps its own', async () => {
    localStorage.setItem(`${localStorePrefix('old')}save.v1`, '{"day":12}');
    localStorage.setItem(`xdb:old:scores`, '[]');
    expect((await carryData('old', 'new', { policy: 'update' })).ok).toBe(true);
    expect(handKeysToContainer('new')).toBe(1);
    expect(inContainer('new', 'save.v1')).toBe('{"day":12}');
    expect(localStorage.getItem(`${localStorePrefix('new')}save.v1`)).toBeNull();
    expect(localStorage.getItem(`xdb:new:scores`)).toBe('[]');
    expect(localStorage.getItem(`${localStorePrefix('old')}save.v1`)).toBe('{"day":12}');
    expect(handKeysToContainer('new')).toBe(0);
  });

  it('never write over what the container has kept, nor touch what is not a key of the script', () => {
    const own = containerStoragePrefix('new');
    localStorage.setItem(`${localStorePrefix('new')}save.v1`, 'older');
    localStorage.setItem(`${own}ls:save.v1`, 'newer');
    localStorage.setItem(`${own}db`, '{}');
    expect(handKeysToContainer('new')).toBe(0);
    expect(inContainer('new', 'save.v1')).toBe('newer');
    expect(localStorage.getItem(`${own}db`)).toBe('{}');
  });

  it('stay where they were when the browser has no room for them', () => {
    const key = `${localStorePrefix('new')}save.v1`;
    localStorage.setItem(key, 'a run');
    const write = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, name: string, value: string) {
      if (name.includes('v2:ls:')) throw new DOMException('full', 'QuotaExceededError');
      write.call(this, name, value);
    });
    expect(handKeysToContainer('new')).toBe(0);
    expect(localStorage.getItem(key)).toBe('a run');
  });
});
