// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mountMock = vi.fn(async (..._args: unknown[]) => ({
  manifest: { name: 'Demo', version: '1.0.0', mode: 'web' },
  engineTier: 'lite',
  appId: 'test',
  shadowRoot: document.createElement('div').attachShadow({ mode: 'open' }),
  frameRoot: document.createElement('div').attachShadow({ mode: 'open' }),
  currentPath: '/',
  navigate: async () => {},
  listVirtualDirectory: () => [],
  seedDatabase: async () => ({}),
  exportDatabase: async () => null,
  flushDatabase: async () => null,
  getDatabaseStatus: () => null,
  setGrantedCapabilities: vi.fn(),
  setActive: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock('@softn/container/mount', () => ({
  mountSoftNContainer: (...args: unknown[]) => mountMock(...args),
}));

import { assembleContainerApplication } from '../src/assembleContainer';
import { loadPageContainerApplication } from '../src/loadContainer';
import { mountApplication, type RunnableApplication } from '../src/mountSingleApp';

describe('zero-React single-shell (assembleContainer, loadPageContainerApplication, mountApplication)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mountMock.mockClear();
    localStorage.clear();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('assembleContainerApplication reads both nested config.theme.mode and top-level manifest.theme', async () => {
    const ac = new AbortController();
    const topLevel = await assembleContainerApplication({
      textFiles: new Map([
        ['index.html', '<!doctype html><html><body>Hi</body></html>'],
        ['manifest.json', JSON.stringify({ name: 'TopTheme', version: '1.0.0', main: 'index.html', theme: 'light' })],
      ]),
      readManifest: () => ({ name: 'TopTheme', version: '1.0.0', main: 'index.html', theme: 'light' } as never),
      appId: 'test:top',
      grantScope: 'scope',
      signal: ac.signal,
    });
    expect(topLevel.themeMode).toBe('light');

    const nested = await assembleContainerApplication({
      textFiles: new Map([
        ['index.html', '<!doctype html><html><body>Hi</body></html>'],
        [
          'manifest.json',
          JSON.stringify({ name: 'NestedTheme', version: '1.0.0', main: 'index.html', config: { theme: { mode: 'dark' } } }),
        ],
      ]),
      readManifest: () =>
        ({ name: 'NestedTheme', version: '1.0.0', main: 'index.html', config: { theme: { mode: 'dark' } } }) as never,
      appId: 'test:nested',
      grantScope: 'scope',
      signal: ac.signal,
    });
    expect(nested.themeMode).toBe('dark');
  });

  it('loadPageContainerApplication rejects cross-origin pageUrl and fails closed on permission.json 500', async () => {
    const ac = new AbortController();
    await expect(
      loadPageContainerApplication(
        { pageUrl: 'https://evil.example/app.html', documentUrl: 'https://good.example/index.html', runtimeScripts: [] },
        ac.signal
      )
    ).rejects.toThrow();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/permission.json')) {
        return new Response('Internal Server Error', { status: 500 });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    await expect(
      loadPageContainerApplication(
        {
          pageUrl: 'https://good.example/site/index.html',
          documentUrl: 'https://good.example/site/index.html',
          text: '<!doctype html><html><head><title>App</title></head><body><p>Hi</p></body></html>',
          runtimeScripts: [],
        },
        ac.signal
      )
    ).rejects.toThrow(/500/);
  });

  it('loadPageContainerApplication tolerates SPA text/html fallbacks, skips non-stylesheet <link>, preserves HTML5 <data>, and hashes external JS into grantKey', async () => {
    const ac = new AbortController();
    let scriptVersion = 'console.log("v1");';
    const fetchedUrls: string[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url.endsWith('/app.js')) {
        return new Response(scriptVersion, { status: 200, headers: { 'content-type': 'text/javascript' } });
      }
      if (url.endsWith('/site.css')) {
        return new Response('body { color: red; }', { status: 200, headers: { 'content-type': 'text/css' } });
      }
      // SPA host returning 200 text/html for missing manifest.json / permission.json
      return new Response('<!doctype html><html><body>SPA fallback</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }) as typeof fetch;

    const html = `<!doctype html><html><head>
      <title>Catalog</title>
      <link rel="icon" href="./favicon.png" />
      <link rel="stylesheet" href="./site.css" />
      <script type="module" src="./app.js"></script>
    </head><body><data value="42">Forty-two</data></body></html>`;

    const first = await loadPageContainerApplication(
      {
        pageUrl: 'https://good.example/shop/index.html',
        documentUrl: 'https://good.example/shop/index.html',
        text: html,
        runtimeScripts: [],
      },
      ac.signal
    );

    // Must NOT fetch binary favicon.png
    expect(fetchedUrls.some((u) => u.includes('favicon.png'))).toBe(false);
    // Must fetch stylesheet + script
    expect(first.textFiles.has('site.css')).toBe(true);
    expect(first.textFiles.has('app.js')).toBe(true);
    // Must NOT misclassify HTML5 <data> as legacy .ui (engine: 2 preserved)
    expect(JSON.parse(String(first.containerFiles?.['manifest.json'])).engine).toBe(2);

    // Mutating external app.js must invalidate grantKey
    scriptVersion = 'console.log("v2");';
    const second = await loadPageContainerApplication(
      {
        pageUrl: 'https://good.example/shop/index.html',
        documentUrl: 'https://good.example/shop/index.html',
        text: html,
        runtimeScripts: [],
      },
      ac.signal
    );
    expect(second.grantKey).not.toBe(first.grantKey);
  });

  it('mountApplication renders high-contrast FrameBar & PermissionBar with brand tokens, allowed_hosts details, light ground, and storage alert when blocked', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });

    const app: RunnableApplication = {
      config: {
        id: 'demo-app',
        title: 'Demo App',
        theme: 'dark',
        loadingText: 'Loading Demo…',
        permissionMode: 'prompt',
        directory: { runs: '/api/apps/demo-app/runs', storage: '/api/apps/demo-app/storage' },
      },
      icon: 'data:image/png;base64,iVBORw0KGgo=',
      declared: { permissions: { net: { enabled: true, allowed_hosts: ['api.example.com'] }, storage: { enabled: true } } },
      grantKey: 'single-grant:demo',
      appId: 'single:demo',
      textFiles: new Map([['index.html', '<!doctype html><html><body>Hi</body></html>']]),
      execution: 'worker',
      themeMode: 'light',
      source: '',
      preIncludedLogicPaths: [],
      assets: Object.assign(() => '', { pathOf: () => undefined, dispose: () => {} }),
    };

    const dispose = mountApplication(root, app);

    // FrameBar uses @softn/brand tokens (never --surface / --accent / --font-sans)
    const frameBar = root.querySelector('.softn-frame-bar') as HTMLElement;
    expect(frameBar).not.toBeNull();
    expect(frameBar.getAttribute('style')).toContain('--ink-2');
    expect(frameBar.getAttribute('style')).toContain('--paper');
    expect(frameBar.getAttribute('style')).not.toContain('--surface');
    expect(root.querySelector('.softn-frame-home')).not.toBeNull();

    // PermissionBar has consent attributes & "What this means" with allowed_hosts
    const permBar = root.querySelector('[data-softn-consent]') as HTMLElement;
    expect(permBar).not.toBeNull();
    expect(permBar.classList.contains('softn-consent-bar')).toBe(true);
    expect(permBar.querySelector('.softn-consent-allow')).not.toBeNull();
    expect(permBar.textContent).toContain('What this means');
    expect(permBar.textContent).toContain('api.example.com');

    // Light app ground is painted immediately without dark flash & .softn-app class exists
    const content = root.querySelector('.application-content') as HTMLElement;
    expect(content.getAttribute('data-theme')).toBe('light');
    expect(content.style.background).toBe('rgb(255, 255, 255)');
    expect(root.querySelector('.softn-app')).not.toBeNull();

    // Blocked storage renders visible [role="alert"] notice above .softn-app
    const alert = root.querySelector('[role="alert"][data-softn-notice="storage"]');
    expect(alert?.textContent).toContain('Records are not being saved');

    setItemSpy.mockRestore();
    dispose();
  });
});
