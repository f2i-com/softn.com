/**
 * Which tab a bundle belongs to: identity, never the name.
 *
 * The launcher used to find a running tab by the manifest's name and a
 * placeholder by the file's name. Two builds of Notes, or two unrelated
 * bundles both called Notes, selected the tab already open — the person who
 * had just opened an update was shown the old build with nothing to say so.
 */

import { describe, expect, it } from 'vitest';
import { displayNameFor, findCachedAppTab, findPlaceholder, findRunningTab, findTabForAddress, type TabLike } from '../src/lib/tabIdentity';

const running = (id: string, name: string, appId: string, version?: string): TabLike => ({ id, name, appId, source: '<App/>', version });
const placeholder = (id: string, name: string): TabLike => ({ id, name, source: '' });

describe('cached app ownership for data changes', () => {
  it('identifies running builds without blocking unrelated same-name apps', () => {
    const tabs = [running('t1', 'Notes', 'digest-a')];
    expect(findCachedAppTab(tabs, { origin: 'digest-a', name: 'Renamed' })?.id).toBe('t1');
    expect(findCachedAppTab(tabs, { origin: 'digest-b', name: 'Notes' })).toBeUndefined();
  });
  it('also protects legacy entries and pending placeholders', () => {
    expect(findCachedAppTab([running('t1', 'Notes', 'digest-a')], { name: 'Notes' })?.id).toBe('t1');
    expect(findCachedAppTab([placeholder('p', 'Notes')], { origin: 'digest-a', name: 'Notes' })?.id).toBe('p');
  });
});

describe('findRunningTab', () => {
  it('finds the tab running these exact bytes and not a same-name one', () => {
    const tabs = [running('t1', 'Notes', 'digest-a', '1.0.0'), running('t2', 'Notes', 'digest-b', '1.1.0')];
    expect(findRunningTab(tabs, 'digest-b')?.id).toBe('t2');
    expect(findRunningTab(tabs, 'digest-a')?.id).toBe('t1');
    expect(findRunningTab(tabs, 'digest-c')).toBeUndefined();
  });

  it('does not count a placeholder, which has no bytes yet', () => {
    const tabs = [placeholder('p', 'Notes')];
    expect(findRunningTab(tabs, 'digest-a')).toBeUndefined();
  });
});

describe('findPlaceholder', () => {
  it('claims the placeholder by the id the load was given, whatever it is called', () => {
    const tabs = [placeholder('p1', 'AIChat'), placeholder('p2', 'Notes'), running('t1', 'Notes', 'digest-a')];
    expect(findPlaceholder(tabs, 'p1')?.name).toBe('AIChat');
    expect(findPlaceholder(tabs, 'p2')?.name).toBe('Notes');
  });

  it('claims nothing without an id, and nothing already filled in', () => {
    const tabs = [placeholder('p1', 'Notes'), running('t1', 'Notes', 'digest-a')];
    expect(findPlaceholder(tabs, undefined)).toBeUndefined();
    expect(findPlaceholder(tabs, 't1')).toBeUndefined();
    expect(findPlaceholder(tabs, 'gone')).toBeUndefined();
  });
});

describe('findTabForAddress', () => {
  it('prefers the tab being looked at when two share the address', () => {
    const tabs = [running('t1', 'Notes', 'a'), running('t2', 'Notes', 'b')];
    expect(findTabForAddress(tabs, '~Notes', 't2')?.id).toBe('t2');
    expect(findTabForAddress(tabs, '~Notes', 't1')?.id).toBe('t1');
    expect(findTabForAddress(tabs, '~Notes', null)?.id).toBe('t1');
    expect(findTabForAddress(tabs, '~Notes', 'elsewhere')?.id).toBe('t1');
    expect(findTabForAddress(tabs, '~Other', 't2')).toBeUndefined();
  });

    it('uses the linked release when two tabs have the same address', () => {
      const latest = { ...running('t1', 'Notes', 'new'), directorySlug: 'notes' };
      const path = '/api/apps/notes/bundle.softn?v=1';
      const old = { ...running('t2', 'Notes', 'old'), directorySlug: 'notes', bundleUrl: 'https://example.test' + path };
      expect(findTabForAddress([latest, old], 'notes', 't1', path)).toBe(old);
      expect(findTabForAddress([old, latest], 'notes', 't2', null)).toBe(latest);
      expect(findTabForAddress([latest], 'notes', 't1', path)).toBeUndefined();
    });

    it('finds a directory app by its slug and not by the name its bundle chose', () => {
    const tabs = [{ ...running('t1', 'notes', 'a'), directorySlug: 'my-team-board' }];
    expect(findTabForAddress(tabs, 'my-team-board', null)?.id).toBe('t1');
    expect(findTabForAddress(tabs, 'notes', null)).toBeUndefined();
  });
});

describe('displayNameFor', () => {
  it('appends the version only when two open tabs share a name and differ by it', () => {
    const one = [running('t1', 'Notes', 'a', '1.0.0')];
    expect(displayNameFor(one[0], one)).toBe('Notes');

    const two = [running('t1', 'Notes', 'a', '1.0.0'), running('t2', 'Notes', 'b', '1.1.0')];
    expect(displayNameFor(two[0], two)).toBe('Notes v1.0.0');
    expect(displayNameFor(two[1], two)).toBe('Notes v1.1.0');

    const same = [running('t1', 'Notes', 'a', '1.0.0'), running('t2', 'Notes', 'b', '1.0.0')];
    expect(displayNameFor(same[0], same)).toBe('Notes');

    const unversioned = [running('t1', 'Notes', 'a'), running('t2', 'Notes', 'b', '2.0.0')];
    expect(displayNameFor(unversioned[0], unversioned)).toBe('Notes');
    expect(displayNameFor(unversioned[1], unversioned)).toBe('Notes v2.0.0');
  });
});
