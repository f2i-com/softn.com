import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseConfig, parsePermissions, fetchBytes, digest } from '../src/config';
const base = 'https://example.test/nested/runtime.config.json';
const config = { version: 1, id: 'example', title: 'Example', bundle: './app.softn' };
afterEach(() => vi.unstubAllGlobals());
describe('single application configuration', () => {
  it('resolves files relative to the deployment directory', () => {
    expect(parseConfig({ ...config, permissions: './permission.json' }, base)).toMatchObject({
      bundle: 'https://example.test/nested/app.softn',
      permissions: 'https://example.test/nested/permission.json',
      theme: 'dark',
    });
  });
  it.each([
    'https://other.test/app.softn',
    'javascript:alert(1)',
    'data:text/plain,test',
    'https://user:secret@example.test/a',
    './a#fragment',
  ])('rejects unsafe locations: %s', (bundle) => {
    expect(() => parseConfig({ ...config, bundle }, base)).toThrow();
  });
  it.each([
    { version: 2 },
    { id: '../other' },
    { title: '' },
    { theme: 'script' },
    { sha256: 'bad' },
    { unexpected: true },
    { permissionMode: 'always' },
    { permissionMode: 'preapproved' },
    { trusted: true },
    { directory: [] },
    { directory: { runs: 'https://other.test/runs' } },
    { directory: { page: '/app/x' } },
    { savedLogins: true },
  ])('rejects unsupported settings: %j', (extra) => {
    expect(() => parseConfig({ ...config, ...extra }, base)).toThrow();
  });
  it('takes what it knows of what the app will need, and leaves the rest', () => {
    const needs = (value: unknown) => parseConfig({ ...config, needs: value }, base).needs;
    expect(needs({ engine: 'lite', backend: 'php', sqlite: true, parts: ['react', 'idb'] })).toEqual({ engine: 'lite', backend: 'php', sqlite: true, parts: ['idb', 'react'] });
    // From a newer server: a hint this page does not know must not keep the app from opening.
    expect(needs({ engine: 'cobol', backend: 'lite', sqlite: 'yes', parts: ['holograms', 'three'], also: 1 })).toEqual({ parts: ['three'] });
    expect(parseConfig(config, base)).not.toHaveProperty('needs');
    for (const wrong of [null, 'lite', ['lite'], 1]) expect(() => needs(wrong)).toThrow();
  });
  it('accepts explicit preapproval only for a pinned deployment and defaults to prompting', () => {
    expect(parseConfig(config, base).permissionMode).toBe('prompt');
    expect(parseConfig({ ...config, permissionMode: 'preapproved', sha256: 'a'.repeat(64) }, base).permissionMode).toBe('preapproved');
  });
  it('fills no field with a saved login unless the deployment says so', () => {
    expect(parseConfig(config, base).savedLogins).toBe('deny');
    expect(parseConfig({ ...config, savedLogins: 'allow' }, base).savedLogins).toBe('allow');
  });
  it('resolves the directory endpoints on the same origin as the page', () => {
    const page = 'https://example.test/play/snake';
    expect(
      parseConfig(
        {
          ...config,
          bundle: '/api/apps/snake/bundle.softn?v=3',
          directory: { runs: '/api/apps/snake/runs', storage: '/api/apps/snake/storage' },
        },
        page
      )
    ).toMatchObject({
      bundle: 'https://example.test/api/apps/snake/bundle.softn?v=3',
      directory: {
        runs: 'https://example.test/api/apps/snake/runs',
        storage: 'https://example.test/api/apps/snake/storage',
      },
    });
    expect(parseConfig({ ...config, directory: {} }, base).directory).toEqual({
      runs: undefined,
      storage: undefined,
    });
    expect(parseConfig(config, base).directory).toBeUndefined();
  });
  it('resolves same-origin backendUrl and rejects cross-origin backendUrl', () => {
    expect(parseConfig({ ...config, backendUrl: './backend' }, base).backendUrl).toBe(
      'https://example.test/nested/backend'
    );
    expect(parseConfig({ ...config, backendUrl: '/' }, base).backendUrl).toBe(
      'https://example.test/'
    );
    expect(() => parseConfig({ ...config, backendUrl: 'https://evil.test/api' }, base)).toThrow();
  });
  it('validates declarations without broadening malformed or missing permissions', () => {
    expect(
      parsePermissions({ permissions: { net: { enabled: true, allowed_hosts: ['example.test'] } } })
        .permissions.net?.enabled
    ).toBe(true);
    for (const value of [
      null,
      {},
      { permissions: null },
      { permissions: [] },
      { permissions: { unknown: { enabled: true } } },
      { permissions: { net: { enabled: 'true' } } },
    ])
      expect(() => parsePermissions(value)).toThrow();
  });
  it('different policies and bundles yield different grant identities', async () => {
    expect(await digest(new TextEncoder().encode('bundle:a;net:x'))).not.toBe(
      await digest(new TextEncoder().encode('bundle:a;net:y'))
    );
  });
});
describe('bounded fetch', () => {
  it('does not follow redirects or cache bundle responses', async () => {
    const request = vi.fn(async () => new Response('hello'));
    vi.stubGlobal('fetch', request);
    expect(new TextDecoder().decode(await fetchBytes(base, new AbortController().signal, 10))).toBe(
      'hello'
    );
    expect(request.mock.calls[0]?.length).toBe(2);
    expect(request).toHaveBeenCalledWith(
      base,
      expect.objectContaining({ redirect: 'error', cache: 'no-store' })
    );
  });
  it('lets a caller opt a version-addressed bundle into the browser cache', async () => {
    const request = vi.fn(async () => new Response('hello'));
    vi.stubGlobal('fetch', request);
    await fetchBytes(base, new AbortController().signal, 10, 'default');
    expect(request).toHaveBeenCalledWith(
      base,
      expect.objectContaining({ redirect: 'error', cache: 'default' })
    );
  });
  it('rejects HTTP failures', async () => {
    vi.stubGlobal('fetch', async () => new Response('missing', { status: 404 }));
    await expect(fetchBytes(base, new AbortController().signal, 10)).rejects.toThrow();
  });
  it('enforces the size cap for streamed responses without Content-Length', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(6));
              c.enqueue(new Uint8Array(6));
              c.close();
            },
          })
        )
    );
    await expect(fetchBytes(base, new AbortController().signal, 10)).rejects.toThrow('size');
  });
});

describe('multi-page routing config fields', () => {
  const valid = { version: 1, id: 'studio', title: 'Studio', bundle: '/api/apps/studio/bundle.softn' };

  it('accepts safe root-relative basePath and initialPath and normalizes trailing basePath slash', () => {
    const cfg = parseConfig(
      { ...valid, basePath: '/play/studio/', initialPath: '/blog/post.html?tab=1#top' },
      base
    );
    expect(cfg.basePath).toBe('/play/studio');
    expect(cfg.initialPath).toBe('/blog/post.html?tab=1#top');
  });

  it.each([
    ['//evil.test/play', '/'],
    ['https://evil.test/play', '/'],
    ['play/studio', '/'],
    ['/play/../admin', '/'],
    ['/play/studio?x=1', '/'],
    ['/play/studio#frag', '/'],
    ['/play/studio', 'about.html'],
    ['/play/studio', '//evil.test/about.html'],
    ['/play/studio', '/../../secret'],
    ['/play/studio', '/about\\evil'],
  ])('rejects unsafe routing config (%s, %s)', (basePath, initialPath) => {
    expect(() => parseConfig({ ...valid, basePath, initialPath }, base)).toThrow();
  });

  it('accepts a valid trimmed entitlementToken and rejects blank, whitespace, or oversized tokens', () => {
    const token = 'eyJhbGciOiJFZERTQSJ9.eyJsaWNlbnNlSWQiOiJsaWMtMSJ9.sig_abc123';
    expect(parseConfig({ ...valid, entitlementToken: ` ${token} ` }, base).entitlementToken).toBe(token);
    expect(parseConfig(valid, base).entitlementToken).toBeUndefined();
    const envelope = {
      tokenVersion: 1,
      algorithm: 'Ed25519',
      keyId: 'zipp-ext-entitlement-2026-1',
      payloadBase64Url: 'eyJzdWIiOiJ0ZXN0In0',
      signature: 'c2lnbmF0dXJl',
    };
    const compactEnvelope = JSON.stringify(envelope);
    expect(parseConfig({ ...valid, entitlementToken: envelope }, base).entitlementToken).toBe(compactEnvelope);
    expect(parseConfig({ ...valid, entitlementToken: JSON.stringify(envelope, null, 2) }, base).entitlementToken).toBe(
      compactEnvelope
    );
    for (const bad of ['', '   ', 'a b', 'tok\nen', 123, {}, { tokenVersion: 2 }, '{"bad":true}', 'x'.repeat(16385)]) {
      expect(() => parseConfig({ ...valid, entitlementToken: bad }, base)).toThrow(/entitlement/i);
    }
  });
});
