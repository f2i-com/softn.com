import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { afterFirstPaint } from '../src/lib/afterFirstPaint';

/** The frames the page has asked for, drawn when the test says so. */
let frames: FrameRequestCallback[] = [];
const draw = () => frames.splice(0).forEach((frame) => frame(0));
const turn = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  frames = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('waits until a frame has been drawn, and is not run in it', async () => {
  const task = vi.fn();
  afterFirstPaint(task);
  await turn();
  expect(task).not.toHaveBeenCalled();
  draw();
  // The browser paints when the frame's callbacks have returned.
  expect(task).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(task).toHaveBeenCalledTimes(1));
  vi.advanceTimersByTime(1000);
  expect(task).toHaveBeenCalledTimes(1);
});

it('does not wait for ever: a machine that is busy, and a tab in the background', async () => {
  const task = vi.fn();
  afterFirstPaint(task);
  vi.advanceTimersByTime(299);
  expect(task).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(task).toHaveBeenCalledTimes(1);
  draw();
  await turn();
  expect(task).toHaveBeenCalledTimes(1);

  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const hidden = vi.fn();
  afterFirstPaint(hidden);
  vi.advanceTimersByTime(0);
  expect(hidden).toHaveBeenCalledTimes(1);
});
