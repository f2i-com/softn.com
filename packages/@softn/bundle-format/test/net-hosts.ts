/**
 * Entries `allowed_hosts` may hold, plain and odd. One list for every place that
 * decides where an app may go: the container's test and the runtime's run it through
 * their own check and through the question a person is asked, and hold the two together.
 */
export const NET_HOST_ENTRIES: readonly string[] = [
  // Plain ones, and the ways a plain one is written.
  'api.example.com', 'API.Example.COM', '  api.example.com\t', 'api.example.com.', 'api.example.com...', 'localhost', 'router',
  // Several at once.
  '*', '*.', '*.example.com', '*.com', '*.b_c.example.com', '**.example.com', 'a.*.example.com',
  // Names no rule for a name allows, and a browser goes to.
  'a_b.attacker.com', '_dmarc.attacker.com', '-x.attacker.com', 'x-.attacker.com', '!x.attacker.com', 'x!y.attacker.com', '~x.attacker.com',
  "it's.attacker.com", 'a,b.attacker.com', '(a).attacker.com', 'a=b&c.attacker.com', '%41.attacker.com', 'a..attacker.com', '.attacker.com',
  // A letter that turns into a plain one when it is made small.
  '\u212aelvin.attacker.com',
  // Addresses of numbers.
  '203.0.114.7', '1.2.3', '0x7f.1', '2130706433', '[2001:db9::1]', '[2001:DB9:0:0:0:0:0:1]', '[::1]', '2001:db9::1',
  // What is not a host: an address, a port, a sentence, nothing.
  'https://api.example.com', 'https://api.example.com/v1', 'api.example.com:8443', 'api.example.com/v1', 'user@api.example.com', '//api.example.com',
  'münchen.example.com', 'xn--mnchen-3ya.example.com', 'api\u202e.example.com', 'api\u200b.example.com', 'nothing at all. Press Allow', 'a b.example.com', 'a\\b.example.com', '', '   ', '.', '\n',
  // Every mark a keyboard has, in the middle of a name.
  ...Array.from({ length: 0x7f - 0x21 }, (_, i) => `m${String.fromCharCode(0x21 + i)}n.example.com`),
  // Longer than any name can be.
  `${'long.'.repeat(80)}example.com`,
];

/** Addresses worth trying against an entry: everything it could be meant for, or taken for. */
export function addressesFor(entry: string): string[] {
  const text = entry.trim();
  const bare = text.toLowerCase().replace(/\.+$/, '');
  const under = bare.replace(/^\*+\./, '');
  return [entry, `https:${text}`, ...[text, bare, `${bare}.`, `${bare}..`, under, `x.${under}`, `x.${bare}`, 'elsewhere.example.org'].map((host) => `https://${host}/`)];
}

/** Whether a question that names these sites (`*.` and a domain is all under it) has told a person of this host. */
export function isTold(sites: readonly string[], host: string): boolean {
  const name = host.replace(/\.+$/, '');
  // `https://./` is the root of all names, and no site.
  return name === '' || sites.some((site) => site === name || (site.startsWith('*.') && (name === site.slice(2) || name.endsWith(site.slice(1)))));
}
