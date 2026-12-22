/** The line above Play. It may leave a thing out, but it may not say one that is not so. */
import { describe, expect, it } from 'vitest';
import type { AppHosting } from '../src/lib/api';
import { trustLine } from '../src/lib/trust';

const hosted = (over: Partial<AppHosting> = {}): AppHosting => ({
  mode: 'server', serverHosted: true, browserSupported: false, backendUrl: null, customBackendUrl: null, withholdBackend: false, sandbox: 'zipp-safe-sandbox', ...over,
});

describe('trustLine', () => {
  it('says where an app runs, what it asks for, and that it does not ask for the internet', () => {
    expect(trustLine({ capabilities: [] })).toBe('Runs in a sandbox on your device. Asks for no permissions.');
    expect(trustLine({ capabilities: ['camera'] })).toBe('Runs in a sandbox on your device. Asks for: camera. Does not ask for the internet.');
  });
  it('never says an app stays off the internet when it asks for the network, or for a service that is reached over it', () => {
    for (const capability of ['net', 'storage', 'sync', 'ai']) {
      expect(trustLine({ capabilities: [capability] }), capability).not.toMatch(/not ask/);
    }
    expect(trustLine({ capabilities: ['camera'], hosting: hosted() })).not.toMatch(/not ask|on your device/);
  });
  it('does not say an app runs on the device when part of it runs elsewhere', () => {
    expect(trustLine({ capabilities: [], hosting: hosted() })).toBe('Part of it runs on a SoftN server, where its data is kept. Asks for no permissions.');
    expect(trustLine({ capabilities: [], hosting: hosted({ customBackendUrl: 'https://api.example.com/v1' }) })).toContain('runs on api.example.com, a server its publisher chose');
    // The app's own backend on SoftN, named in full by its publisher, is not somebody else's server.
    expect(trustLine({ capabilities: [], hosting: hosted({ backendUrl: '/api/apps/notes/backend', customBackendUrl: 'https://softn.com/api/apps/notes/backend' }) })).toContain('runs on a SoftN server');
    expect(trustLine({ capabilities: [], external: { host: 'play.example.com' } })).toBe('Plays on play.example.com, in a new tab. That site runs it, not SoftN.');
  });
  it('says who allowed what a trusted app is given without asking', () => {
    expect(trustLine({ capabilities: ['camera'], trusted: true })).toContain('Allowed by the site owner: camera.');
  });
});
