/** The sites the question to the person names are the sites the container then lets an app reach (sanitize.ts and bundle-format's allowedHost). */
import { expect, it } from 'vitest';
import { netReach } from '@softn/bundle-format/capabilities';
import { isExternalUrlAllowed } from '../src/sanitize';

it.each([' API.Example.com ', 'api.example.com...', 'a_b.example.com', '-x.example.com'])('reaches the site the question reads in %j', (entry) => {
  const net = { enabled: true, allowed_hosts: [entry] };
  expect(isExternalUrlAllowed(`https://${netReach(net).sites[0]}/`, net, true)).toBe(true);
  expect(isExternalUrlAllowed('https://example.org/', net, true)).toBe(false);
});

it('lets nothing out for a list whose every entry is no site’s name', () => {
  const net = { enabled: true, allowed_hosts: ['https://api.example.com/', '', 'a b.example.com'] };
  expect(netReach(net)).toMatchObject({ any: false, sites: [], unread: 3 });
  for (const url of ['https://api.example.com/', 'https://example.org/']) expect(isExternalUrlAllowed(url, net, true), url).toBe(false);
});
