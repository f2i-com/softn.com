import { afterEach, describe, expect, it, vi } from 'vitest';
import { STALLED_MESSAGE, TOO_SLOW_MESSAGE, watchForStall } from '../src/stall';

describe('watchForStall', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('aborts with STALLED_MESSAGE when no bytes arrive before the stall timeout', () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    watchForStall(controller, 1000, 5000);
    vi.advanceTimersByTime(999);
    expect(controller.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(controller.signal.aborted).toBe(true);
    expect((controller.signal.reason as Error).message).toBe(STALLED_MESSAGE);
  });

  it('resets the inactivity timer on touch() until the hard ceiling elapses', () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const watch = watchForStall(controller, 1000, 2500);
    vi.advanceTimersByTime(800);
    watch.touch();
    vi.advanceTimersByTime(800);
    expect(controller.signal.aborted).toBe(false);
    watch.touch();
    vi.advanceTimersByTime(800);
    expect(controller.signal.aborted).toBe(false);
    vi.advanceTimersByTime(100);
    expect(controller.signal.aborted).toBe(true);
    expect((controller.signal.reason as Error).message).toBe(TOO_SLOW_MESSAGE);
  });

  it('clears all timers on stop()', () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const watch = watchForStall(controller, 1000, 2000);
    watch.stop();
    vi.advanceTimersByTime(10_000);
    expect(controller.signal.aborted).toBe(false);
  });
});
