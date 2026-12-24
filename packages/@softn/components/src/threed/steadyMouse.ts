/**
 * A held mouse without the jumps that no hand makes.
 *
 * Chromium invents one when the page around the view is laid out again. A remote desktop knows
 * places and no movement, so every return of the pointer to the window arrives as one: hundreds
 * of pixels in a single event, out of a mouse at rest, and the view spins. A real flick grows over
 * several events. So a jump waits for the next event, and counts when that goes on the same way.
 *
 * Game Studio packs the same rule into its games: apps/softn-game/src/steadyMouse.ts.
 */
export function steadyMouse() {
  let before = 0, at = -Infinity, x = 0, y = 0, waits = false, drawn = 0, gap = 0;
  return {
    /** With every picture. After a long one, more movement has gathered in a single event. */
    drawn(now: number) {
      gap = drawn ? now - drawn : 0;
      drawn = now;
    },
    /** What to turn by for this movement, at this time in milliseconds. */
    move(dx: number, dy: number, now: number): [number, number] {
      const size = Math.hypot(dx, dy);
      if (!(size > 0)) return [0, 0];
      const soon = now - at < 150, late = Math.max(gap, drawn ? now - drawn : 0);
      const most = (140 + (soon ? 3 * before : 0)) * Math.max(1, Math.min(6, late / 40));
      const held = Math.hypot(x, y), same = dx * x + dy * y > 0.7 * size * held;
      at = now;
      if (waits && soon && same && size > held / (held > 500 ? 4 : 8)) {
        waits = false;
        before = size;
        return [x + dx, y + dy];
      }
      waits = size > most;
      before = waits ? 0 : size;
      if (!waits) return [dx, dy];
      x = dx;
      y = dy;
      return [0, 0];
    },
  };
}
