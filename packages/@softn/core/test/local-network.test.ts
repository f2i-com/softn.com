/**
 * `net` with no host list is the internet, not the person's own computer or
 * network. A bundle granted `net` could send a request to a router's admin
 * page, a printer or a development server on the person's machine — from an
 * image tag, with no script at all — and those answer whoever reaches them.
 * Such an address is reached only when the app names it in `allowed_hosts`,
 * as every app in use that talks to one already does.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { netReach } from '../src/runtime/capabilities';
import { describeHostAllowlist, describeNetDestination, isLocalHostname } from '../src/runtime/egress-policy';

const anyHost = { enabled: true, allow_http: true };

describe('the sites a declaration names', () => {
  it('are held to as the person was asked about them, however they are written', () => {
    for (const entry of [' API.Example.com ', 'api.example.com...', 'a_b.example.com', '-x.example.com']) {
      const net = { enabled: true, allowed_hosts: [entry] };
      const [site] = netReach(net).sites;
      expect(describeNetDestination(`https://${site}/`, net), entry).toEqual({ allowed: true });
      expect(describeHostAllowlist(`wss://${site}/`, net), entry).toEqual({ allowed: true });
    }
    // A list whose every entry is no site's name is still a list: it opens nothing, and not everything.
    const unread = { enabled: true, allowed_hosts: ['https://api.example.com/', ''] };
    expect(netReach(unread)).toMatchObject({ any: false, sites: [], unread: 2 });
    for (const url of ['https://api.example.com/', 'https://example.org/']) expect(describeNetDestination(url, unread).allowed, url).toBe(false);
    expect(describeHostAllowlist('wss://example.org/', unread).allowed).toBe(false);
  });
});

describe('the person’s own computer and network', () => {
  it('are not reached with net alone', () => {
    for (const url of [
      'http://localhost:3000/api',
      'http://127.0.0.1:18765/',
      'http://2130706433/',
      'http://192.168.1.1/admin',
      'http://10.0.0.5/',
      'http://172.20.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://100.64.0.1/',
      'http://0.0.0.0/',
      'http://[::1]/',
      'http://[fd00::1]/',
      'http://[fe80::1]/',
      'http://[::ffff:127.0.0.1]/',
      'https://printer.local/',
      'https://db.internal/',
      'https://router.home.arpa/',
      'https://app.localhost/',
    ]) {
      const verdict = describeNetDestination(url, anyHost);
      expect(verdict.allowed, url).toBe(false);
    }
  });

  it('include names only a local resolver answers, and IPv4 written in IPv6', () => {
    for (const url of [
      'https://router/',
      'http://intranet/',
      'https://nas.lan/',
      'https://media.home/',
      'https://wiki.corp/',
      'https://hr.intranet/',
      'https://box.private/',
      'https://pi.localdomain/',
      'http://[fec0::1]/',
      'http://[64:ff9b::7f00:1]/',
      'http://[64:ff9b:1::1]/',
      'http://[::7f00:1]/',
    ]) {
      expect(describeNetDestination(url, anyHost).allowed, url).toBe(false);
    }
  });

  it('are reached when the app names them', () => {
    expect(describeNetDestination('http://127.0.0.1:18765/', { ...anyHost, allowed_hosts: ['127.0.0.1'] }).allowed).toBe(true);
    expect(describeNetDestination('http://localhost/x', { ...anyHost, allowed_hosts: ['localhost'] }).allowed).toBe(true);
  });

  it('leave the internet as it was', () => {
    for (const url of ['https://example.com/', 'https://172.32.0.1/', 'https://8.8.8.8/', 'https://[2001:db8::1]/', 'https://[::ffff:808:808]/', 'https://[64:ff9b::808:808]/', 'https://homepage.example/', 'https://lan.example.com/']) {
      expect(describeNetDestination(url, anyHost).allowed, url).toBe(true);
    }
    expect(isLocalHostname('local.example.com')).toBe(false);
  });
});

/**
 * Nor is `net` with no host list the site the app is opened on. A request to
 * it from markup (`<img src>`) is one of the site's own: it goes with the
 * visitor's session, to an API that takes it for the visitor's doing.
 */
describe('the site the app is opened on', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const openedOn = (origin: string) => vi.stubGlobal('location', { origin });

  it('is not reached with net alone, however it is written', () => {
    openedOn('https://apps.example.com');
    for (const url of ['https://apps.example.com/api/tasks', 'https://APPS.example.com:443/', 'https://apps.example.com./api/tasks']) {
      expect(describeNetDestination(url, anyHost).allowed, url).toBe(false);
    }
    for (const url of ['https://example.com/', 'https://apps.example.com:8443/', 'https://api.example.com/']) {
      expect(describeNetDestination(url, anyHost).allowed, url).toBe(true);
    }
  });

  it('is reached when the app names it, and the refusal says how to', () => {
    openedOn('https://apps.example.com');
    const refused = describeNetDestination('https://apps.example.com/api/tasks', { enabled: true });
    const reason = refused.allowed ? '' : refused.reason;
    expect(reason).toContain('apps.example.com');
    // What it says to write is what works.
    const said = /permission\.json: (\{.*\})/.exec(reason);
    expect(said, reason).not.toBeNull();
    const { permissions } = JSON.parse(said![1]) as { permissions: { net: { enabled: boolean; allowed_hosts: string[] } } };
    expect(permissions.net.enabled).toBe(true);
    expect(describeNetDestination('https://apps.example.com/api/tasks', permissions.net).allowed).toBe(true);
  });
});
