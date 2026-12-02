import { afterEach, expect, it, vi } from 'vitest';
import { loadServedContainerApplication } from '../src/loadContainer';
import { parsePack } from '../src/pack';

const base = 'https://example.test/games/';
const digest = 'a'.repeat(64);

function pack(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    id: 'sample',
    title: 'Example',
    theme: 'dark',
    loadingText: 'Loading…',
    permissionMode: 'prompt',
    digest,
    manifest: {
      name: 'Example',
      version: '1.0.0',
      main: 'ui/main.ui',
      files: { ui: ['ui/main.ui'], logic: ['logic/main.logic'], xdb: [], assets: ['images/a.png'] },
      config: { execution: 'worker' },
    },
    declared: null,
    text: {
      'ui/main.ui':
        '<logic src="../logic/main.logic" />\n<App><Image src={asset("images/a.png")} /></App>',
      'logic/main.logic':
        'let sampleClicks = 0\nfunction increment() { sampleClicks = sampleClicks + 1 }',
      'permission.json': '{"permissions":{"net":{"enabled":true}}}',
    },
    entries: { 'images/a.png': 300 },
    ...overrides,
  };
}

afterEach(() => vi.unstubAllGlobals());

function serve(body: unknown, calls: string[] = []) {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push(url);
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
    if (url.includes('?entry=')) {
      return new Response(new Uint8Array([1, 2, 3]));
    }
    return new Response(JSON.stringify(body));
  });
  return calls;
}

it('fetches the source pack and binary entries and prepares the container app from them', async () => {
  const calls = serve(pack());
  const app = await loadServedContainerApplication('/games/index.php', base, new AbortController().signal);
  expect(calls[0]).toBe('https://example.test/games/index.php?source');
  expect(calls[1]).toMatch(/^https:\/\/example\.test\/games\/index\.php\?entry=images\/a\.png&v=/);
  expect(String(app.containerFiles?.['logic/main.logic'])).toContain('let sampleClicks = 0');
  expect(String(app.containerFiles?.['logic/main.logic'])).toContain('function increment()');
  expect(app.appId).toBe('served:/games/index.php:sample');
  expect(app.execution).toBe('worker');
  expect(app.config).toEqual({
    title: 'Example',
    theme: 'dark',
    loadingText: 'Loading…',
    permissionMode: 'prompt',
  });
  expect(app.declared).toEqual({ permissions: { net: { enabled: true } } });
  expect(app.grantKey).toMatch(/^single-grant:[a-f0-9]{64}$/);
  expect(app.textFiles.has('ui/main.ui')).toBe(true);
  expect(app.assets('images/a.png')).toBe('/games/index.php?entry=images/a.png');
  expect(app.assets('images/b.png')).toBe('');
  app.assets.dispose();
});

it('prefers the operator sidecar over the bundle declaration', async () => {
  serve(pack({ declared: { permissions: { camera: { enabled: true } } } }));
  const app = await loadServedContainerApplication('/games/index.php', base, new AbortController().signal);
  expect(app.declared).toEqual({ permissions: { camera: { enabled: true } } });
  app.assets.dispose();
});

it('falls back to the legacy manifest declaration without a permission.json', async () => {
  const p = pack();
  delete (p.text as Record<string, string>)['permission.json'];
  (p.manifest as Record<string, unknown>).permissions = { network: true, filesystem: false };
  serve(p);
  const app = await loadServedContainerApplication('/games/index.php', base, new AbortController().signal);
  expect(app.declared).toEqual({ permissions: { net: { enabled: true }, files: undefined } });
  app.assets.dispose();
});

it('scopes the consent key to the endpoint, the bundle digest and the declaration', async () => {
  serve(pack());
  const first = await loadServedContainerApplication('/games/index.php', base, new AbortController().signal);
  serve(pack({ digest: 'b'.repeat(64) }));
  const second = await loadServedContainerApplication(
    '/games/index.php',
    base,
    new AbortController().signal
  );
  serve(pack());
  const third = await loadServedContainerApplication('/other/index.php', base, new AbortController().signal);
  expect(first.grantKey).not.toBe(second.grantKey);
  expect(first.grantKey).not.toBe(third.grantKey);
  for (const app of [first, second, third]) app.assets.dispose();
});

it('stops on a malformed bundle declaration instead of treating it as absent', async () => {
  serve(pack({ text: { ...pack().text, 'permission.json': '{"permissions":{"teleport":{}}}' } }));
  await expect(
    loadServedContainerApplication('/games/index.php', base, new AbortController().signal)
  ).rejects.toThrow('Invalid permission declaration');
});

it.each([
  ['https://other.test/index.php', 'another origin'],
  ['/games/index.php?x=1', 'a query'],
])('refuses %s (%s) as an endpoint', async (endpoint) => {
  serve(pack());
  await expect(
    loadServedContainerApplication(endpoint, base, new AbortController().signal)
  ).rejects.toThrow();
});

it.each<[Record<string, unknown>, string]>([
  [{ version: 2 }, 'version'],
  [{ id: 'Not Valid' }, 'id'],
  [{ theme: 'blue' }, 'theme'],
  [{ digest: 'xyz' }, 'digest'],
  [{ manifest: { name: 'x' } }, 'manifest'],
  [{ text: { '../escape.ui': '' } }, 'text name'],
  [{ entries: { 'images/a.png': -1 } }, 'entry size'],
  [{ entries: { 'ui/main.ui': 3 } }, 'entry that is also text'],
  [{ extra: 1 }, 'unknown key'],
])('refuses a pack with a bad %j (%s)', (override) => {
  expect(() => parsePack(pack(override))).toThrow();
});

it('serves a pack whose manifest names only its entry (no files)', async () => {
  // audit-apps H1: the pack parser refused any manifest without `files`.
  const p = pack();
  delete (p.manifest as Record<string, unknown>).files;
  serve(p);
  const app = await loadServedContainerApplication('/games/index.php', base, new AbortController().signal);
  expect(app.textFiles.has('ui/main.ui')).toBe(true);
  app.assets.dispose();
});

it('refuses a pack whose main file is not in the text', async () => {
  serve(pack({ manifest: { ...pack().manifest, main: 'ui/missing.ui' } }));
  await expect(
    loadServedContainerApplication('/games/index.php', base, new AbortController().signal)
  ).rejects.toThrow('Invalid application manifest');
});

it('reads the side the project declares from the manifest the server passed on, as the archive host does', async () => {
  // softn-serve.php hands on the manifest's `config.theme` beside
  // `config.execution`; the deployment's own `theme` is a different thing
  // (the default a project that declares no side is drawn in), and the
  // runtime had only ever read that one.
  serve(pack({ theme: 'dark', manifest: { ...pack().manifest, config: { execution: 'worker', theme: { primary: '#c7ee53', mode: 'light' } } } }));
  const light = await loadServedContainerApplication('/games/index.php', base, new AbortController().signal);
  expect(light.themeMode).toBe('light');
  expect(light.config.theme).toBe('dark');
  light.assets.dispose();

  serve(pack());
  const silent = await loadServedContainerApplication('/games/index.php', base, new AbortController().signal);
  expect(silent.themeMode).toBeUndefined();
  silent.assets.dispose();
});

it('reports each piece of the pack as it arrives, so a slow download keeps its deadline moving', async () => {
  // ServedApp gives the load a minute with nothing arriving, not a minute in
  // all; the minute starts over each time this is told something arrived.
  const text = new TextEncoder().encode(JSON.stringify(pack({ entries: {} })));
  const pieces = 4;
  const size = Math.ceil(text.length / pieces);
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < pieces; i++) controller.enqueue(text.subarray(i * size, (i + 1) * size));
      controller.close();
    },
  })));
  let arrived = 0;
  const app = await loadServedContainerApplication('/games/index.php', base, new AbortController().signal, () => arrived++);
  expect(app.config.title).toBe('Example');
  expect(arrived).toBeGreaterThanOrEqual(pieces);
});

it('forwards same-origin backendUrl and supports frontendRoot for v2 containers', async () => {
  serve(
    pack({
      backendUrl: './backend',
      manifest: {
        engine: 2,
        name: 'BrewDesk',
        version: '1.0.0',
        main: 'index.html',
        frontendRoot: 'public',
        files: {},
      },
      text: {
        'public/index.html': '<!doctype html><html><body>BrewDesk</body></html>',
      },
      entries: {},
    })
  );
  const app = await loadServedContainerApplication('/games/index.php', base, new AbortController().signal);
  expect(app.webContainer).toBe(true);
  expect(app.config.backendUrl).toBe('https://example.test/games/backend');
  expect(app.containerFiles?.['public/index.html']).toContain('BrewDesk');
  app.assets.dispose();

  serve(pack({ backendUrl: 'https://evil.test/api' }));
  await expect(
    loadServedContainerApplication('/games/index.php', base, new AbortController().signal)
  ).rejects.toThrow('Files must be on the same origin');
});
