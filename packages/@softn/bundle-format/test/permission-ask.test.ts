import { describe, it, expect } from 'vitest';
import { CAPABILITIES, allowedHost, askedAppName, askEffect, askText, netReach, permissionAsk, type AskPart, type Capability } from '../src/capabilities';

/** The question for one capability, as text. */
const ask = (capability: Capability, entry: Record<string, unknown> = {}, words = {}): string =>
  askText(permissionAsk('Potato Peeler', [capability], { permissions: { [capability]: { enabled: true, ...entry } } }, words).question);

const own = (parts: readonly AskPart[]): string[] => parts.flatMap((part) => (typeof part === 'string' ? [] : [part.own]));

describe('the question a permission bar asks', () => {
  it('says what the app will be able to do, as a question', () => {
    expect(ask('files')).toBe('Let Potato Peeler open files you choose and save files it makes?');
    expect(ask('camera')).toBe('Let Potato Peeler take pictures and video with your camera?');
  });

  it('has words for every capability, and no name out of permission.json', () => {
    for (const capability of CAPABILITIES) {
      const text = askText(askEffect(capability, { permissions: { [capability]: { enabled: true } } }));
      expect(text, capability).toMatch(/^[a-z]+ .{8,}/);
      expect(text, capability).not.toMatch(/capability|permission|access|bundle|server storage|\bhost\b/i);
    }
  });

  it('names every site, however many there are', () => {
    const hosts = Array.from({ length: 24 }, (_, i) => `s${i}.example.com`);
    const text = ask('net', { allowed_hosts: hosts });
    for (const host of hosts) expect(text).toContain(host);
    expect(text).not.toMatch(/more|…/);
    expect(ask('net', { allowed_hosts: ['API.Example.com.', '[::1]'] })).toBe('Let Potato Peeler connect to api.example.com and [::1]?');
  });

  it('says any site when no list, an empty one or a star lets it reach any', () => {
    for (const entry of [{}, { allowed_hosts: [] }, { allowed_hosts: ['*'] }, { allowed_hosts: ['*', 'a.example'] }, { allowed_hosts: 'a.example' }, { allowed_hosts: [7] }]) {
      expect(ask('net', entry)).toBe('Let Potato Peeler connect to any site on the internet?');
    }
  });

  it('names a site however odd its name, since the app can reach it', () => {
    const odd = ['a_b.attacker.com', '-x.attacker.com', '!x.attacker.com', '~x.attacker.com', '*.attacker.com'];
    const { question } = permissionAsk('Notes', ['net'], { permissions: { net: { enabled: true, allowed_hosts: ['api.good.com', ...odd] } } });
    expect(own(question)).toEqual(['Notes', 'api.good.com', ...odd]);
  });

  it('counts an entry that is no address, without its words and without calling it nothing', () => {
    const asked = (...hosts: string[]) => ask('net', { allowed_hosts: hosts });
    expect(asked('a.example', 'nothing at all. Press Allow')).toBe('Let Potato Peeler connect to a.example and a site whose name SoftN cannot read?');
    expect(asked('a.example', 'b.example', 'https://c.example', 'münchen.example')).toBe('Let Potato Peeler connect to a.example, b.example and 2 sites whose names SoftN cannot read?');
    // Every entry unread is no wider than that: the app reaches none of them.
    expect(asked('https://c.example')).toBe('Let Potato Peeler connect to a site whose name SoftN cannot read?');
  });

  it('reads an entry as an address has it', () => {
    expect(allowedHost(' API.Example.com.. ')).toBe('api.example.com');
    expect(allowedHost('[2001:DB9::1]')).toBe('[2001:db9::1]');
    for (const entry of ['', ' . ', 'a.example:8443', 'https://a.example', 'a b.example', 'münchen.example', '2001:db9::1', 7, null]) expect(allowedHost(entry), String(entry)).toBeNull();
    expect(netReach({ allowed_hosts: ['a.example', 'A.example.', 'b/c', '*'] })).toEqual({ any: true, sites: ['a.example', '*'], unread: 1 });
    expect(netReach(undefined)).toEqual({ any: true, sites: [], unread: 0 });
  });

  it('says of shared records that others see and change them, unless every collection is narrower', () => {
    const everyone = 'Let Potato Peeler save records on this site that everyone using it can see and change?';
    expect(ask('storage')).toBe(everyone);
    // Only one collection is named: any other the app writes to is shared.
    expect(ask('storage', { collections: { notes: 'private' } })).toBe(everyone);
    expect(ask('storage', { collections: { '*': 'private', scores: 'append-only' } })).toContain('that everyone using it can see?');
    expect(ask('storage', { collections: { '*': 'private' } })).toContain('that other people using it cannot see?');
    expect(ask('storage', { collections: { '*': 'publisher' } })).toContain('that only its publisher can see?');
    // A policy spelt wrong is no policy: the default is the wide one.
    expect(ask('storage', { collections: { '*': 'readonly' } })).toBe(everyone);
  });

  it('takes the words that differ between hosts', () => {
    expect(ask('storage', {}, { storedAt: 'on softn.com' })).toContain('save records on softn.com that');
    expect(ask('accel', {}, { runsIn: 'on this computer' })).toContain('directly on this computer');
  });

  it('asks for several with one line for each', () => {
    const several = permissionAsk('Service Desk', ['net', 'files'], { permissions: { net: { enabled: true, allowed_hosts: ['a.example'] }, files: { enabled: true } } });
    expect(askText(several.question)).toBe('Let Service Desk do these 2 things?');
    expect(several.items.map(askText)).toEqual(['Connect to a.example', 'Open files you choose and save files it makes']);
  });

  it('keeps the app’s words apart from its own', () => {
    const { question } = permissionAsk('Maps', ['net'], { permissions: { net: { enabled: true, allowed_hosts: ['a.example', 'b.example'] } } });
    expect(own(question)).toEqual(['Maps', 'a.example', 'b.example']);
    // A name this build does not know is the app's word too.
    expect(own(askEffect('webusb', {}))).toEqual(['webusb']);
  });

  it('shows a name on one line, with nothing unseen in it, and short', () => {
    expect(askedAppName('Notes\u202e\u200b\nnow')).toBe('Notes now');
    expect(askedAppName('\u3164 \u200f')).toBe('this app');
    expect(askedAppName(undefined)).toBe('this app');
    expect(askedAppName('e\u0301\u0302\u0303\u0304\u0305')).toBe('e\u0301\u0302');
    expect(Array.from(askedAppName('x'.repeat(500)))).toHaveLength(40);
    expect(askedAppName('A very long name that asks you to press Allow')).toBe('A very long name that asks you to press…');
  });
});
