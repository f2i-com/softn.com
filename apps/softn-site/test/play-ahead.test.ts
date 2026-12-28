// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../src/lib/appUrls', () => ({ PLAY_URL: '/play' }));
import { APP_UP_TO, forgetPlayAhead, playAhead, playAheadProps, playAheadWhenIdle } from '../src/lib/playAhead';

const PAGE = `<!doctype html><html><head>
<script type="module" crossorigin src="/shared/assets/index-a.js"></script>
<link rel="modulepreload" crossorigin href="/shared/assets/chunk-b.js">
<link rel="stylesheet" crossorigin href="/shared/assets/index-c.css">
<link rel="stylesheet" crossorigin href="/shared/assets/in-the-page.css" disabled>
<link rel="preload" href="/api/apps/maple/bundle.softn?v=3&amp;sha256=0b" as="fetch" crossorigin="anonymous" />
<link rel="preload" href="/shared/container-runtime/1/engines/lite.wasm" as="fetch" crossorigin="anonymous" />
<link rel="preload" href="https://elsewhere.example/x.js" as="script" />
<link rel="canonical" href="/app/maple" />
</head><body></body></html>`;
const RUNTIME = ['/shared/assets/index-a.js', '/shared/assets/chunk-b.js', '/shared/assets/index-c.css', '/shared/container-runtime/1/engines/lite.wasm'];
const BUNDLE = '/api/apps/maple/bundle.softn?v=3&sha256=0b';

const maple = { slug: 'maple', size: 1000 };

let answer: ReturnType<typeof vi.fn>;
const kept = () => [...document.head.querySelectorAll('link[rel=prefetch]')].map((link) => link.getAttribute('href'));
const line = (connection?: object) => Object.defineProperty(navigator, 'connection', { configurable: true, value: connection });

beforeEach(() => {
  vi.useFakeTimers();
  document.head.replaceChildren();
  forgetPlayAhead();
  line();
  answer = vi.fn(async () => new Response(PAGE));
  vi.stubGlobal('fetch', answer);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('an app’s page fetches the player and the engines, and not the app', async () => {
  playAheadWhenIdle(maple);
  expect(answer).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1500);
  expect(answer.mock.calls).toEqual([['/play/maple']]);
  expect(kept()).toEqual(RUNTIME);
});

it('a page that is left before that fetches nothing', async () => {
  playAheadWhenIdle(maple)();
  await vi.advanceTimersByTimeAsync(5000);
  expect(answer).not.toHaveBeenCalled();
});

it('a mouse that rests on Play, and a finger on it, fetch the app as well, each file once', async () => {
  const { onPointerEnter, onPointerLeave, onPointerDown } = playAheadProps(maple);
  const mouse = { pointerType: 'mouse' } as React.PointerEvent<HTMLElement>;
  onPointerEnter!(mouse);
  await vi.advanceTimersByTimeAsync(40);
  onPointerLeave!(mouse);
  await vi.advanceTimersByTimeAsync(1000);
  expect(answer).not.toHaveBeenCalled();
  // A finger may be scrolling the list.
  onPointerDown!({ pointerType: 'touch' } as React.PointerEvent<HTMLElement>);
  await vi.advanceTimersByTimeAsync(1000);
  expect(answer).not.toHaveBeenCalled();
  onPointerEnter!(mouse);
  await vi.advanceTimersByTimeAsync(80);
  expect(kept().sort()).toEqual([...RUNTIME, BUNDLE].sort());
  onPointerDown!(mouse);
  await vi.advanceTimersByTimeAsync(0);
  expect(kept()).toHaveLength(RUNTIME.length + 1);
  expect(answer).toHaveBeenCalledTimes(1);
});

it('a large app is not begun: leaving the page would throw away what had come of it', async () => {
  await playAhead({ slug: 'maple', size: APP_UP_TO + 1 }, true);
  expect(kept()).toEqual(RUNTIME);
});

it('nothing is fetched ahead for a visitor who saves data, and on a slow line only when Play is about to be pressed', async () => {
  line({ saveData: true, effectiveType: '4g' });
  await playAhead(maple, true);
  line({ effectiveType: '3g' });
  await playAhead(maple);
  expect(answer).not.toHaveBeenCalled();
  await playAhead(maple, true);
  expect(kept()).toContain(BUNDLE);
});

it('a page that cannot be read is asked for again, and one that is refused names nothing', async () => {
  answer.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(new Response(PAGE, { status: 404 }));
  await playAhead(maple, true);
  expect(kept()).toEqual([]);
  await playAhead(maple, true);
  expect(answer).toHaveBeenCalledTimes(2);
  expect(kept()).toEqual([]);
});
