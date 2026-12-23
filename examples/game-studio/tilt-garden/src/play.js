import { makeGround, tray, water } from './ground.js'
import { leanOf, makeMarble, makeRolling, radius } from './marble.js'
import { makeThings } from './things.js'

export const medals = ['Gold', 'Silver', 'Bronze']
export const medalOf = (board, time) => (time ? board.times.findIndex((t) => time <= t) : -1)
/** One board while it is played: the marbles, the lanterns, what is lost and won. `tell` hears of everything. */
export function makePlay(board, tell = () => {}) {
  const ground = makeGround(board), play = { board, ground, time: 0, lost: 0, done: false, tilt: [0, 0], lean: [0, 0], lit: [], found: [], balls: [], going: false }
  const heard = (what, data) => {
    if (what === 'lost') {
      play.lost++
      data.ball.wait = 1.1
    }
    tell(what, data)
  }
  const things = (play.things = makeThings(board, ground, heard)), roll = makeRolling({ ...things, heightAt: ground.heightAt, kindAt: ground.kindAt }, heard)
  const bowls = board.bowls ?? [], lanterns = board.lanterns ?? [], blossoms = board.blossoms ?? []
  play.blossoms = blossoms.map(([x, z, y]) => ({ x, z, y: (y ?? ground.heightAt(x, z)) + 0.34 }))
  /** The height of whatever is highest there and stays where it is. */
  const top = (x, z) => things.decks.reduce((y, d) => {
    const s = d.moves || d.kind === 'ice' ? undefined : d.under(x, z)
    return s && !s.out ? Math.max(y, s.y) : y
  }, ground.heightAt(x, z))
  const put = (ball, [x, z]) => {
    Object.assign(ball, makeMarble(ball.i), { x, y: top(x, z) + radius + 0.02, z, home: [x, z], firm: [x, z], held: false, rest: 0 })
  }
  /** Firm all around, so that a marble that is put there stays. */
  const firm = (x, z) => {
    const y = top(x, z)
    for (let i = 0; i < 8; i++) if (Math.abs(top(x + Math.cos(i * 0.785) * 0.4, z + Math.sin(i * 0.785) * 0.4) - y) > 0.14) return false
    return y > water + 0.04
  }
  const starts = board.starts ?? [board.start]
  play.begin = () => {
    Object.assign(play, { time: 0, lost: 0, done: false, going: false, tilt: [0, 0], lean: [0, 0], lit: lanterns.map(() => false), found: blossoms.map(() => false), balls: starts.map((at, i) => (put((play.balls[i] = makeMarble(i)), at), play.balls[i])) })
    things.clock = 0
    things.free = false
  }
  /** `x` and `z` are how the player leans the tray, together at most 1. */
  play.step = (dt, x, z) => {
    const want = leanOf(x, z)
    // The tray follows the hands, not at once.
    for (const k of [0, 1]) play.lean[k] += (want[k] - play.lean[k]) * (1 - Math.exp(-dt * 11))
    play.tilt = play.lean
    if (!play.going && Math.hypot(x, z) > 0.1) play.going = true
    if (play.going && !play.done) play.time += dt
    things.step(dt, play.balls)
    roll.lean(...play.lean)
    roll.push = things.wind
    roll.step(play.balls, dt)
    for (const ball of play.balls) {
      if (ball.lost) {
        if ((ball.wait -= dt) <= 0 && !play.done) {
          put(ball, ball.home)
          // It lies still until the player has seen it.
          ball.held = true
          ball.rest = 0.5
          tell('back', { ball })
        }
        continue
      }
      if (ball.rest > 0 && (ball.rest -= dt) <= 0 && !play.done) ball.held = false
      ball.look = (ball.look ?? 0) + 1
      if (ball.look % 12 === 0 && ball.ground && !ball.on?.moves && ball.on?.kind !== 'ice' && firm(ball.x, ball.z)) ball.firm = [ball.x, ball.z]
      lanterns.forEach(([a, b], i) => {
        if (play.lit[i] || Math.hypot(ball.x - a, ball.z - b) > 1.75 || !ball.ground || ball.on?.moves) return
        play.lit[i] = true
        things.free = play.lit.every(Boolean)
        ball.home = ball.firm
        tell('lit', { i, x: a, z: b, left: play.lit.filter((v) => !v).length })
      })
      play.blossoms.forEach((o, i) => {
        if (play.found[i] || Math.hypot(ball.x - o.x, ball.y - o.y, ball.z - o.z) > 0.62) return
        play.found[i] = true
        tell('found', { i, ...o, left: play.found.filter((v) => !v).length })
      })
      if (board.goal && !play.done && Math.hypot(ball.x - board.goal[0], ball.z - board.goal[1]) < 0.42 && ball.ground) {
        if (things.free || !lanterns.length) finish(ball)
        else if (!ball.told || play.time - ball.told > 4) {
          ball.told = play.time
          tell('early', { left: play.lit.filter((v) => !v).length })
        }
      }
    }
    if (bowls.length && !play.done) {
      const full = bowls.map(([a, b]) => play.balls.some((m) => !m.lost && Math.hypot(m.x - a, m.z - b) < 0.34 && Math.hypot(m.vx, m.vz) < 0.5))
      full.forEach((v, i) => {
        if (v && !play.lit[i]) tell('bowl', { i, x: bowls[i][0], z: bowls[i][1], left: full.filter((f) => !f).length })
      })
      play.lit = full
      play.rest = full.every(Boolean) ? (play.rest ?? 0) + dt : 0
      if (play.rest > 0.8) finish(play.balls[0])
    }
  }
  function finish(ball) {
    play.done = true
    if (board.goal) Object.assign(ball, { held: true, vx: 0, vz: 0 })
    tell('done', { ball })
  }
  play.begin()
  return play
}
export { tray }
