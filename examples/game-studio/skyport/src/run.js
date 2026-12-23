import { makeRunner, tall } from './runner.js'
import { makeWorld } from './world.js'

/** What a jump, a hand and a direction are, letter by letter. */
export const hands = { a: { x: 1, up: false }, b: { x: 1, up: true }, c: { x: 0, up: false }, d: { x: 0, up: true }, e: { x: -1, up: false }, f: { x: -1, up: true } }
export const shipLong = 16
/** One run through a stage by the rules, without a picture. `tell` hears of everything that happens. */
export function makeRun(stage, tell = () => {}) {
  const world = makeWorld(stage, tell), me = makeRunner(world, tell), lowest = Math.min(...stage.decks.map((d) => d[1]), ...(stage.balloons ?? []).map((b) => b[1] - (b[2] ?? 5)))
  const run = {
    stage, world, me, time: 0, left: false, flag: -1, got: [false, false, false], falls: 0, wait: 0, done: false,
    /** One tick with what the hands do. */
    step(hand) {
      if (run.wait > 0) {
        // The rescue balloon is on its way.
        run.wait -= 1 / 120
        world.step(1 / 120)
        if (!run.done) run.time += 1 / 120
        if (run.wait <= 0) {
          const [x, y] = run.flag < 0 ? stage.start : stage.flags[run.flag]
          me.place(x, y)
          tell('back', me)
        }
        return
      }
      // The clock starts with the first step.
      if (!run.left && (hand.x || hand.up)) run.left = true
      if (run.left && !run.done) run.time += 1 / 120
      world.step(1 / 120, me)
      me.step(hand)
      stage.coins.forEach(([x, y], i) => {
        if (run.got[i] || Math.abs(x - me.x) > 0.85 || y < me.y - 0.5 || y > me.y + tall + 0.6) return
        run.got[i] = true
        tell('coin', { i, x, y })
      })
      stage.flags.forEach(([x, y], i) => {
        if (i <= run.flag || Math.abs(x - me.x) > 1.2 || Math.abs(y - me.y) > 2) return
        run.flag = i
        tell('flag', { i, x, y })
      })
      if (!run.done && me.on?.kind === 'ship') {
        run.done = true
        tell('done', run)
      }
      const floor = Math.max(lowest - 9, Math.min(...near(me.x)) - 14)
      if (me.y < floor) {
        run.falls++
        run.wait = 0.9
        tell('fall', me)
      }
    },
  }
  /** The heights of what is around, so that nobody falls for longer than it takes to see that they do. */
  const tops = stage.decks.map(([x, y, w]) => [x - 14, x + w + 14, y]), near = (x) => {
    const list = tops.filter(([a, b]) => x > a && x < b).map((t) => t[2])
    return list.length ? list : [lowest]
  }
  me.place(...stage.start)
  return run
}
