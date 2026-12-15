import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { viewportFrames } from '../src/viewportFrames';

describe('game editor preview scheduling', () => {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => frames.delete(handle));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    frames.clear();
  });
  function frame(time: number) {
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback(time);
  }

  it('coalesces edits and draws every fast frame until animation stops', () => {
    const draw = vi.fn((now: number) => now < 32);
    const loop = viewportFrames(draw);
    loop.request();
    loop.request();
    for (const now of [0, 16, 32, 48]) frame(now);
    expect(draw.mock.calls).toEqual([[0], [16], [32]]);
    loop.request();
    frame(9000);
    expect(draw).toHaveBeenLastCalledWith(9000);
  });

  it('allows interaction after a slow GPU frame and resumes with the current animation time', () => {
    const draw = vi.fn(() => true);
    const loop = viewportFrames(draw);
    loop.request();
    frame(0);
    frame(1800);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
    vi.advanceTimersByTime(1000);
    frame(2800);
    frame(2816);
    expect(draw.mock.calls).toEqual([[0], [2800], [2816]]);
  });

  it('prioritizes input over a pending or delayed automatic frame and cancels on close', () => {
    const draw = vi.fn(() => true);
    const loop = viewportFrames(draw);
    loop.request();
    frame(0);
    loop.request();
    frame(600);
    frame(1200);
    loop.request();
    frame(1216);
    expect(draw.mock.calls).toEqual([[0], [600], [1216]]);
    expect(vi.getTimerCount()).toBe(0);
    frame(2000);
    expect(vi.getTimerCount()).toBe(1);
    loop.dispose();
    vi.runAllTimers();
    loop.request();
    frame(3000);
    expect(draw).toHaveBeenCalledTimes(3);
    expect(frames.size).toBe(0);
  });
});
