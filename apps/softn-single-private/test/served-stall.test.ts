// @vitest-environment jsdom
/**
 * The privately served zero-React page waits for its source pack to stop arriving,
 * not to finish, as the standalone shell does.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@softn/container/mount', () => ({
  mountSoftNContainer: vi.fn(async (target: HTMLElement, opts: { onReady?: () => void }) => {
    const marker = document.createElement('p');
    marker.setAttribute('data-app', 'true');
    marker.textContent = 'The app';
    target.replaceChildren(marker);
    opts.onReady?.();
    return {
      manifest: { name: 'Example', version: '1.0.0', main: 'ui/main.ui', mode: 'legacy-ui' },
      engineTier: 'lite',
      appId: 'served:test',
      shadowRoot: target as unknown as ShadowRoot,
      frameRoot: target as unknown as ShadowRoot,
      currentPath: '/',
      navigate: async () => {},
      listVirtualDirectory: () => [],
      seedDatabase: async () => ({}),
      exportDatabase: async () => null,
      flushDatabase: async () => null,
      getDatabaseStatus: () => ({}),
      setGrantedCapabilities: () => {},
      setActive: () => {},
      dispose: () => {},
    };
  }),
}));

import { mountServedApp } from '../src/ServedApp';

const pack = new TextEncoder().encode(
  JSON.stringify({
    version: 1,
    id: 'sample',
    title: 'Example',
    theme: 'dark',
    loadingText: 'Loading…',
    permissionMode: 'prompt',
    digest: 'a'.repeat(64),
    manifest: { name: 'Example', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'] } },
    declared: null,
    text: { 'ui/main.ui': '<App><Text>Hello</Text></App>', 'permission.json': '{"permissions":{}}', 'notes.txt': 'x'.repeat(4096) },
    entries: {},
  })
);

function trickle(gap: number, pieces: number, signal?: AbortSignal): ReadableStream<Uint8Array> {
  const size = Math.ceil(pack.length / 4);
  let sent = 0;
  let finished = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      signal?.addEventListener('abort', () => {
        if (finished) return;
        finished = true;
        controller.error(signal.reason);
      }, { once: true });
    },
    pull(controller) {
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          if (finished || sent >= pieces) return;
          controller.enqueue(pack.subarray(sent * size, (sent + 1) * size));
          sent++;
          if (sent * size >= pack.length) {
            finished = true;
            controller.close();
          }
          resolve();
        }, gap);
      });
    },
  });
}

const element = document.createElement('div');
document.body.append(element);
let dispose: (() => void) | undefined;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  element.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function serve(gap: number, pieces: number) {
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => new Response(trickle(gap, pieces, init?.signal ?? undefined)));
}

async function run(ms: number) {
  for (let elapsed = 0; elapsed < ms; elapsed += 5000) {
    await vi.advanceTimersByTimeAsync(5000);
  }
}

const boot = { version: 1 as const, endpoint: '/games/index.php', loadingText: 'Loading…' };

it('opens an app whose pack takes three minutes to arrive, a piece every 50 seconds', async () => {
  serve(50_000, 4);
  dispose = mountServedApp(element, boot);
  await run(200_000);
  for (let i = 0; i < 200 && !element.querySelector('[data-app], [role="alert"]'); i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  expect(element.querySelector('[role="alert"]')).toBeNull();
  expect(element.querySelector('[data-app]')).not.toBeNull();
});

it('fails a pack that stops arriving, after a minute with nothing, and says so', async () => {
  serve(1000, 1);
  dispose = mountServedApp(element, boot);
  await run(55_000);
  expect(element.querySelector('[role="alert"]')).toBeNull();
  await run(10_000);
  for (let i = 0; i < 50 && !element.querySelector('[role="alert"]'); i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  expect(element.querySelector('h1')?.textContent).toBe('Unable to open this application');
  expect(element.querySelector('details p')?.textContent).toMatch(/stopped/i);
});
