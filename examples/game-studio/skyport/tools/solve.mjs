// Looks for a fast way through a stage, from landing to landing: where to run up, when to jump, how long to hold.
import { hands, makeRun } from '../src/run.js'

const copy = (o) => {
  const c = {}
  for (const k in o) if (typeof o[k] !== 'function') c[k] = o[k]
  return c
}
const holds = [7, 22, 45, 80, 130, 240, 480], steers = [20, 42, 70, 110, 900]
/** The first in, by the smallest number. */
function makeHeap() {
  const list = []
  return {
    get size() { return list.length },
    push(o) {
      let i = list.push(o) - 1
      for (let p; i && list[(p = (i - 1) >> 1)].f > o.f; i = p) [list[i], list[p]] = [list[p], list[i]]
    },
    pop() {
      const top = list[0], last = list.pop()
      if (list.length) {
        list[0] = last
        for (let i = 0; ; ) {
          const [a, b] = [2 * i + 1, 2 * i + 2], n = list[b] && list[b].f < list[a].f ? b : a
          if (!list[n] || list[n].f >= list[i].f) break
          ;[list[i], list[n]] = [list[n], list[i]]
          i = n
        }
      }
      return top
    },
  }
}
/** `greed` above 1 finds a way sooner and a little slower one. With `all`, every token must be taken. */
export function solve(stage, { greed = 1.25, most = 4000, all = false, tell } = {}) {
  const run = makeRun(stage), { me, world } = run, parts = [me, ...world.things, ...world.moving, ...world.gusts], ids = new Map([...world.still, ...world.moving].map((d, i) => [d, i]))
  const save = () => ({ parts: parts.map(copy), time: world.time, run: { time: run.time, left: run.left, flag: run.flag, done: run.done, falls: run.falls, wait: run.wait, got: [...run.got] } })
  const load = (s) => {
    s.parts.forEach((o, i) => Object.assign(parts[i], o))
    world.time = s.time
    Object.assign(run, s.run, { got: [...s.run.got] })
  }
  const coins = all ? stage.coins : [], points = [...stage.flags, ...coins, [stage.ship[0] + 1, stage.ship[1]]].sort((a, b) => a[0] - b[0])
  const left = points.map(() => 0)
  for (let i = points.length - 2; i >= 0; i--) left[i] = left[i + 1] + Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1])
  const open = makeHeap(), closed = new Set()
  let far = 0, looked = 0
  /** A state as a place to go on from. */
  function add(from, tape) {
    let { next } = from
    const near = (p) => (coins.includes(p) ? run.got[stage.coins.indexOf(p)] : run.flag >= stage.flags.indexOf(p))
    while (next < points.length - 1 && near(points[next])) next++
    const p = points[next], things = world.things.reduce((n, o) => (Math.abs(o.decks[0].x0 - me.x) < 16 ? n * 5 + Math.round((o.u ?? 0) * 4 + (o.sink ?? 0) + (o.t ? 1 : 0)) : n), 0)
    const key = [next, ids.get(me.on), Math.round(me.x * 1.5), me.on ? 0 : Math.round(me.y), Math.round(me.vx / 5), Math.round(world.time * 3), things].join()
    if (closed.has(key) && !run.done) return
    closed.add(key)
    const rest = Math.hypot(p[0] - me.x, Math.max(0, p[1] - me.y)) + left[next]
    if (me.x > far) far = me.x
    open.push({ f: run.time + (greed * rest) / 7.6, next, state: save(), from, tape, time: run.time, done: run.done })
  }
  run.left = true
  add({ next: 0 }, [])
  while (open.size && looked < most) {
    const node = open.pop()
    if (node.done) {
      const tape = []
      for (let o = node; o.tape; o = o.from) tape.unshift(...o.tape)
      return { time: node.time, looked, tape }
    }
    if (++looked % 500 === 0) tell?.(`${looked}: x ${far.toFixed(1)}, ${node.time.toFixed(1)} s, ${open.size} open`)
    /** Do something and see where it ends. */
    const act = (plan, ends) => {
      load(node.state)
      const tape = []
      for (let i = 0; i < 1100; i++) {
        const hand = plan(i), last = tape[tape.length - 1]
        run.step(hands[hand])
        if (last?.[1] === hand) last[0]++
        else tape.push([1, hand])
        if (run.falls) return
        if (run.done || ends(i)) {
          add(node, tape)
          return
        }
      }
    }
    const { on, x: at } = node.state.parts[0]
    if (!on) {
      // In an updraft, under the umbrella: a little this way or that way.
      for (const hand of ['b', 'd', 'f']) act(() => hand, (i) => i > 40 || me.on)
      for (const hand of ['a', 'e']) act(() => hand, () => me.on)
      continue
    }
    act(() => 'c', (i) => i > 30)
    for (const [go, up] of [['a', 'b'], ['e', 'f']]) {
      act(() => go, (i) => i > 34 && me.on)
      const way = go === 'a' ? 1 : -1, edge = way > 0 ? on.x1 : on.x0
      for (const late of [false, true]) {
        if (late && (edge - at) * way > 9) continue
        for (const hold of holds) for (const steer of steers) {
          if (steer < 900 && hold > 130) continue
          let start = late ? -1 : 0, was = false
          act((i) => {
            if (start < 0 && ((me.on && (((way > 0 ? me.on.x1 : me.on.x0) - me.x) * way < 0.12 || (i > 12 && Math.abs(me.vx) < 0.5))) || i > 170)) start = i
            if (start < 0) return go
            const t = i - start
            if (!t) return go
            const push = t < hold, turn = t < steer
            return turn ? (push ? up : go) : push ? 'd' : 'c'
          }, (i) => {
            if (start < 0 || i < start + 4) return false
            // From an updraft one can go anywhere.
            if (!was && me.open && hold > 130 && steer === 900 && world.lift(me.x, me.y)) return (was = true)
            return !!me.on
          })
        }
      }
    }
  }
  return { far, looked }
}
/** What the hands do as text: how many ticks, and a letter for what it is. */
export const pack = (tape) => {
  const list = []
  for (const [n, hand] of tape) {
    if (list.length && list[list.length - 1][1] === hand) list[list.length - 1][0] += n
    else list.push([n, hand])
  }
  return list.map(([n, hand]) => n + hand).join('')
}
