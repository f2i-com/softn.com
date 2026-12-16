/**
 * Only queue an animation frame when the previous draw left time for the
 * editor. A slow software renderer can stall the next rAF for seconds while
 * it finishes reflections and shadow maps. Give input and layout a turn
 * before drawing again. A change from the editor always takes priority.
 */
export function viewportFrames(draw: (now: number) => boolean, minInterval = 0) {
  let frame: number | undefined;
  let wake: ReturnType<typeof setTimeout> | undefined;
  let started: number | undefined;
  let disposed = false;

  function request() {
    if (disposed) return;
    started = undefined;
    if (wake !== undefined) {
      clearTimeout(wake);
      wake = undefined;
    }
    frame ??= requestAnimationFrame(tick);
  }

  function tick(now: number) {
    frame = undefined;
    if (disposed) return;
    // Only measure consecutive animation frames, never time spent idle.
    const elapsed = started === undefined ? 0 : now - started;
    if (elapsed > 150) {
      started = undefined;
      wake = setTimeout(request, Math.min(1000, elapsed));
      return;
    }
    // Keep idle animation from saturating a high-refresh phone display.
    // Input requests clear started and bypass the cap. Allow frame jitter.
    if (started !== undefined && elapsed + 1 < minInterval) {
      frame = requestAnimationFrame(tick);
      return;
    }
    const animated = draw(now);
    if (animated && !disposed && frame === undefined) {
      started = now;
      frame = requestAnimationFrame(tick);
    }
  }

  function dispose() {
    disposed = true;
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (wake !== undefined) clearTimeout(wake);
  }

  return { request, dispose };
}
