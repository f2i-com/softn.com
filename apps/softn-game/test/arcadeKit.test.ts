import { expect, it } from 'vitest';

// The kit that the made games share is plain JavaScript.
const kit = import.meta.glob<any>('../../../examples/game-studio/arcade/src/*.js');
const { makePace } = await kit['../../../examples/game-studio/arcade/src/pace.js']();
/** After how many seconds of these pictures the kit says that they come late, or nothing. */
function lateAfter(intervals: (i: number) => number, seconds = 30) {
  const pace = makePace();
  for (let i = 0, time = 0; time < seconds * 1000; i++) {
    time += intervals(i);
    if (pace.late(intervals(i))) return time / 1000;
  }
}

it('calls a picture late that is late for seconds, however slow it is', () => {
  for (const interval of [33, 50, 120, 400]) {
    expect(lateAfter(() => interval), `${interval} ms`).toBeGreaterThan(2.9);
    expect(lateAfter(() => interval), `${interval} ms`).toBeLessThan(7);
  }
  // Of pictures that take seconds, the fourth in a row says enough.
  for (const interval of [1200, 6000]) expect(lateAfter(() => interval), `${interval} ms`).toBe(interval * 4 / 1000);
});
it('forgives the pauses of loading, a screen of another rate and a page that nobody saw', () => {
  expect(lateAfter(() => 16.7)).toBeUndefined();
  expect(lateAfter(() => 20)).toBeUndefined();
  // Eight long pauses while a scene is built, and one now and then after it.
  expect(lateAfter(i => i < 8 ? 240 : i % 40 ? 16.7 : 180)).toBeUndefined();
  expect(lateAfter(i => i % 2 ? 16.7 : 33)).toBeUndefined();
  expect(lateAfter(i => i % 30 ? 16.7 : 60000, 3000)).toBeUndefined();
});

it('lets a figure follow its pose at any speed and in frames of any length', async () => {
  const { makeFigure } = await kit['../../../examples/game-studio/arcade/src/figure.js']();
  const pose = (y: number) => ({ hips: [0, y, 0], sit: [0, 0, 0], back: [0, 0, 0], head: [0, 0, 0], handL: [.3, y, .2], handR: [-.3, y, .2], footL: [.1, 0, 0], footR: [-.1, 0, 0], kneeL: [0, 0, 1], kneeR: [0, 0, 1], toeL: 0, toeR: 0 });
  for (const quick of [9, 13, 46]) for (const dt of [0, 1 / 144, 1 / 60, 1 / 30, .2]) {
    const figure = makeFigure({ low: pose(.6), high: pose(1) });
    let most = 0;
    for (let i = 0; i < 400; i++) { figure.hold(dt, { high: 1 }, quick); most = Math.max(most, Math.abs(figure.now.hips[1])); }
    expect(most, `${quick} at ${dt}`).toBeLessThan(1.3);
    if (dt) expect(figure.now.hips[1], `${quick} at ${dt}`).toBeCloseTo(1, 2);
  }
});
