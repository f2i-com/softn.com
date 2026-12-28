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

  it('mountApplication renders high-contrast FrameBar & PermissionBar with brand tokens, allowed_hosts details, light ground, and storage alert when blocked', async () => {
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

    // FrameBar uses CSS classes backed by @softn/brand tokens (never --surface / --accent / --font-sans)
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const shellCss = readFileSync(resolve(__dirname, '../src/style.css'), 'utf8');
    const frameBar = root.querySelector('.softn-frame-bar') as HTMLElement;
    expect(frameBar).not.toBeNull();
    expect(shellCss).toContain('--ink-2');
    expect(shellCss).toContain('--paper');
    expect(shellCss).not.toContain('--surface');
    expect(root.querySelector('.softn-frame-home')).not.toBeNull();

    // The question names what each thing asked for does, and every site
    const permBar = root.querySelector('[data-softn-consent]') as HTMLElement;
    expect(permBar).not.toBeNull();
    expect(permBar.classList.contains('softn-consent-bar')).toBe(true);
    expect(permBar.querySelector('.softn-consent-allow')).not.toBeNull();
    expect(permBar.textContent).toContain('Let Demo App do these 2 things?');
    expect([...permBar.querySelectorAll('li')].map((line) => line.textContent)).toEqual([
      'Connect to api.example.com',
      'Save records on localhost that everyone using it can see and change',
    ]);
    // The frame bar, where no app can draw, says that the host is asking
    expect(frameBar.querySelector('.softn-frame-permission')?.getAttribute('aria-label')).toBe('Permission request');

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

  it('offers a game that the browser cannot draw without its picture, and says why', async () => {
    const agent = { version: 1, mode: 'headless', scopes: ['observe', 'simulate'], actions: [], fields: ['status'] };
    const app: RunnableApplication = {
      config: { id: 'woods', title: 'Woods', theme: 'dark', loadingText: 'Loading…', permissionMode: 'prompt', bundle: '/woods.softn' },
      declared: { permissions: {} }, grantKey: 'single-grant:woods', appId: 'single:woods',
      bundleData: new Uint8Array([1]), bundleDigest: 'a'.repeat(64),
      textFiles: new Map([['index.html', '<canvas></canvas>'], ['manifest.json', JSON.stringify({ name: 'Woods', engine: 2, agent })]]),
      execution: 'worker', themeMode: 'dark', source: '', preIncludedLogicPaths: [],
      assets: Object.assign(() => '', { pathOf: () => undefined, dispose: () => {} }),
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const root = document.createElement('div'), old = 'This browser cannot play 3D games: update it, or open the game in a current version of Chrome.';
    document.body.append(root);
    const dispose = mountApplication(root, app);
    const offered = () => [...root.querySelectorAll('button')].some(b => b.textContent === 'Start isolated simulation' && !b.closest('[hidden]'));
    const status = () => root.querySelector('.single-agent-panel [role=status]')!.textContent;
    for (const [line, said] of [['[SoftN] Script startup error: sdk.js:2:573 — ' + old, old], ['Error creating WebGL context.', 'Graphics startup failed. WebGL 2 or WebGPU is unavailable.']]) {
      mountMock.mockClear();
      await vi.waitFor(() => expect(root.querySelector('.single-agent-panel')).toBeTruthy(), 20000);
      [...root.querySelectorAll('button')].find(b => b.textContent === 'Normal play')?.click();
      await vi.waitFor(() => expect(mountMock).toHaveBeenCalled());
      const { onConsole } = mountMock.mock.lastCall![1] as { onConsole: (level: string, text: string) => void };
      onConsole('error', 'TypeError: score is undefined');
      await Promise.resolve();
      expect(offered()).toBe(false);
      onConsole('error', line);
      await Promise.resolve();
      expect([offered(), status()]).toEqual([true, said]);
    }
    dispose();
    // The agent's session has Workers of its own: what was begun for the app is let go of.
    const headStart = { takeWorker: () => null, takeBackendWorker: () => null, dispose: vi.fn() };
    window.history.replaceState(null, '', '?agent=1');
    const disposeAgent = mountApplication(root, app, undefined, undefined, headStart);
    window.history.replaceState(null, '', location.pathname);
    expect(headStart.dispose).toHaveBeenCalledTimes(1);
    disposeAgent();
  }, 30000);

  it('rests the focus on the app once it is ready, where nothing has it, so that a gamepad reaches it before a click', () => {
    const app: RunnableApplication = {
      config: { id: 'focus-test', title: 'Focus Test', theme: 'dark', loadingText: 'Loading…', permissionMode: 'prompt' },
      declared: { permissions: {} }, grantKey: 'single-grant:focus-test', appId: 'single:focus-test',
      textFiles: new Map([['index.html', '<!doctype html><html><body>Hi</body></html>']]),
      execution: 'worker', themeMode: 'dark', source: '', preIncludedLogicPaths: [],
      assets: Object.assign(() => '', { pathOf: () => undefined, dispose: () => {} }),
    };
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const field = document.createElement('input');
    const readied = (before: () => void): Element | null => {
      mountMock.mockClear();
      const root = document.createElement('div');
      document.body.append(root, field);
      const dispose = mountApplication(root, app);
      before();
      (mountMock.mock.calls[0][1] as { onReady: () => void }).onReady();
      const focused = document.activeElement;
      dispose();
      (focused as HTMLElement).blur();
      return focused;
    };
    expect(readied(() => undefined)?.className).toBe('application-content');
    expect(readied(() => field.focus())).toBe(field);
    // In a frame of a page the person is typing into.
    hasFocus.mockReturnValue(false);
    expect(readied(() => undefined)).toBe(document.body);
  });

  it('provides accessible More menu (Escape + click-outside), preserves folded permission state across Hide/Show, validates icon URLs, and restores html data-theme', async () => {
    const { isSafeIconUrl } = await import('../src/favicon');
    expect(isSafeIconUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeIconUrl('https://evil.example/icon.png')).toBe(false);
    expect(isSafeIconUrl('data:image/svg+xml,<svg onload=alert(1)/>')).toBe(false);
    expect(isSafeIconUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isSafeIconUrl('/assets/icon.png')).toBe(true);

    // 1. Framed app: accessible More menu + persistent folded permission state across Hide/Show
    const root = document.createElement('div');
    document.body.appendChild(root);
    const app: RunnableApplication = {
      config: {
        id: 'menu-test',
        title: 'Menu Test',
        theme: 'dark',
        loadingText: 'Loading…',
        permissionMode: 'prompt',
        directory: { runs: '/api/apps/menu-test/runs' },
      },
      declared: { permissions: { net: { enabled: true, allowed_hosts: ['api.example.com'] } } },
      grantKey: 'single-grant:menu-test',
      appId: 'single:menu-test',
      textFiles: new Map([['index.html', '<!doctype html><html><body>Hi</body></html>']]),
      execution: 'worker',
      themeMode: 'dark',
      source: '',
      preIncludedLogicPaths: [],
      assets: Object.assign(() => '', { pathOf: () => undefined, dispose: () => {} }),
    };

    const dispose = mountApplication(root, app);

    // Open More menu via ARIA button
    const moreBtn = root.querySelector('.softn-frame-menu-btn') as HTMLButtonElement;
    const morePopup = root.querySelector('.softn-frame-menu') as HTMLElement;
    expect(moreBtn).not.toBeNull();
    expect(morePopup.getAttribute('role')).toBe('menu');
    expect(morePopup.hidden).toBe(true);

    moreBtn.click();
    expect(moreBtn.getAttribute('aria-expanded')).toBe('true');
    expect(morePopup.hidden).toBe(false);

    // Both editors are given the release that runs, and the app it is a copy of
    const ways = () => [...document.querySelectorAll<HTMLAnchorElement>('.softn-frame-menu a')].filter((link) => link.textContent?.startsWith('Change it'));
    expect(ways().map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Change it with AI', '/studio/?open=%2Fapi%2Fapps%2Fmenu-test%2Fbundle.softn&remix=menu-test'],
      ['Change it by hand', '/builder/?open=%2Fapi%2Fapps%2Fmenu-test%2Fbundle.softn&remix=menu-test'],
    ]);

    // Escape closes menu and returns focus to the button
    morePopup.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(morePopup.hidden).toBe(true);
    expect(moreBtn.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(moreBtn);

    // Re-open and click outside to close
    moreBtn.click();
    expect(morePopup.hidden).toBe(false);
    // Pressed in Safari, an item leaves the focus to what is around the menu.
    document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(morePopup.hidden).toBe(false);
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(morePopup.hidden).toBe(true);

    // PermissionBar: click "Not now" -> folds -> Hide bar -> Show bar -> stays folded!
    const permBar = root.querySelector('[data-softn-consent]') as HTMLElement;
    expect(permBar.getAttribute('role')).toBe('region');
    // What a game that holds the mouse lets go of it for (@softn/container's person-asked.ts): while it asks, and not once folded.
    expect(permBar.getAttribute('data-softn-consent')).toBe('asking');
    const notNowBtn = [...permBar.querySelectorAll('button')].find((b) => b.textContent?.includes('Not now')) as HTMLButtonElement;
    notNowBtn.click();
    expect(root.querySelector('[data-softn-consent]')?.textContent).toContain('Review permissions');
    expect(root.querySelector('[data-softn-consent]')?.getAttribute('data-softn-consent')).toBe('');

    const hideBtn = [...root.querySelectorAll('.softn-frame-bar button')].find((b) => b.textContent?.trim() === 'Hide') as HTMLButtonElement;
    hideBtn.click();
    const peekBtn = root.querySelector('.chrome-peek') as HTMLButtonElement;
    expect(peekBtn).not.toBeNull();
    peekBtn.click();
    expect(root.querySelector('[data-softn-consent]')?.textContent).toContain('Review permissions');
    expect(root.querySelector('.softn-consent-allow')).toBeNull();
    // With the frame bar there, the way back is in it, and no strip takes a row from the app
    expect(root.querySelector('.softn-frame-bar [data-softn-consent]')).not.toBeNull();
    expect(root.querySelector('.softn-consent-chip-strip')).toBeNull();
    dispose();

    // 2. Unframed app sets data-theme on <html> and restores original value on dispose()
    document.documentElement.setAttribute('data-theme', 'dark');
    const root2 = document.createElement('div');
    document.body.appendChild(root2);
    const unframedApp: RunnableApplication = {
      ...app,
      config: { id: 'unframed', title: 'Unframed', theme: 'light', loadingText: 'Loading…', permissionMode: 'prompt' },
      declared: { permissions: {} },
      themeMode: 'light',
    };
    const dispose2 = mountApplication(root2, unframedApp);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    dispose2();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    document.documentElement.removeAttribute('data-theme');
  });

  it('offers no editor a copy that would not work: part of the app stays on its server, or it is a compiled program', () => {
    const offered = (bundle: string, manifest: object) => {
      const root = document.createElement('div');
      document.body.appendChild(root);
      const dispose = mountApplication(root, {
        config: { id: 'desk', title: 'Desk', theme: 'dark', loadingText: 'Loading…', permissionMode: 'prompt', bundle, directory: { runs: '/api/apps/desk/runs' } },
        declared: { permissions: {} },
        grantKey: 'single-grant:desk',
        appId: 'single:desk',
        textFiles: new Map([['index.html', '<!doctype html><p>Hi</p>'], ['manifest.json', JSON.stringify(manifest)]]),
        execution: 'worker',
        source: '',
        preIncludedLogicPaths: [],
        assets: Object.assign(() => '', { pathOf: () => undefined, dispose: () => {} }),
      });
      const labels = [...root.querySelectorAll('.softn-frame-menu [role="menuitem"]')].map((item) => item.textContent).filter((label) => label?.startsWith('Change it'));
      dispose();
      root.remove();
      return labels;
    };
    expect(offered('/api/apps/desk/bundle.softn?v=2', {})).toEqual(['Change it with AI', 'Change it by hand']);
    expect(offered('/api/apps/desk/bundle.softn?v=2&client=1', {})).toEqual([]);
    expect(offered('/api/apps/desk/bundle.softn?v=2', { applicationRuntime: { name: 'zipp-flash' } })).toEqual(['Change it with AI']);
  });

  it('asks on a page with no frame bar too: no yes from a press meant for the app, and a strip back after Not now', () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    document.body.appendChild(root);
    const app: RunnableApplication = {
      config: { id: 'plain-ask', title: 'Service Desk', theme: 'dark', loadingText: 'Loading…', permissionMode: 'prompt' },
      declared: { permissions: { files: { enabled: true } } },
      grantKey: 'single-grant:plain-ask',
      appId: 'single:plain-ask',
      textFiles: new Map([['index.html', '<!doctype html><html><body>Hi</body></html>']]),
      execution: 'worker',
      themeMode: 'dark',
      source: '',
      preIncludedLogicPaths: [],
      assets: Object.assign(() => '', { pathOf: () => undefined, dispose: () => {} }),
    };
    const dispose = mountApplication(root, app);
    try {
      const press = (label: string) =>
        [...root.querySelectorAll('button')].find((b) => b.textContent === label)!.click();
      expect(root.querySelector('.softn-consent-bar')?.textContent).toContain('Let Service Desk open files you choose and save files it makes?');
      press('Allow');
      expect(root.querySelector('.softn-consent-bar')).not.toBeNull();
      expect(localStorage.getItem('single-grant:plain-ask')).toBeNull();
      press('Not now');
      expect(root.querySelector('.softn-consent-chip-strip')?.textContent).toContain('Running with permissions off.');
      press('Review permissions');
      expect(document.activeElement?.textContent).toBe('Not now');
      vi.advanceTimersByTime(400);
      press('Allow');
      expect(root.querySelector('.softn-consent-bar, .softn-consent-chip-strip')).toBeNull();
      expect(localStorage.getItem('single-grant:plain-ask')).not.toBeNull();
    } finally {
      dispose();
      root.remove();
      localStorage.removeItem('single-grant:plain-ask');
      vi.useRealTimers();
    }
  });

  it('loadPageContainerApplication loads multi-page sub-routes when manifest.json specifies main: "index.html"', async () => {
    const ac = new AbortController();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/manifest.json')) {
        return new Response(
          JSON.stringify({ name: 'MultiSite', version: '1.0.0', engine: 2, main: 'index.html' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const app = await loadPageContainerApplication(
      {
        pageUrl: 'https://good.example/site/about.html',
        documentUrl: 'https://good.example/site/about.html',
        text: '<!doctype html><html><head><title>About</title></head><body><h1>About Us</h1></body></html>',
        runtimeScripts: [],
      },
      ac.signal
    );

    expect(app.textFiles.has('about.html')).toBe(true);
    expect(JSON.parse(String(app.containerFiles?.['manifest.json'])).main).toBe('about.html');
  });
});
