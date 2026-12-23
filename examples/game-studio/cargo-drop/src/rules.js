import { box, hold, keyOf, lane, placeOf, raft as float_ } from './harbour.js'
import { classes, shifts } from './shifts.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
export const thousands = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009')
/** How fast a container may touch down: as soft as a feather, and hard enough to do damage. */
export const touch = { soft: 0.85, hard: 2.2 }

/**
 * Runs a shift: which container is next, what it pays, and when the ship sails. `tell(what, data)`
 * hears what the picture and the sounds want to know.
 */
export function makeRules(stow, crane, tell) {
  const s = {
    mode: 'ship', shift: 0, level: 1, scene: 'idle', moves: [], next: 0, time: 0, limit: 0, pay: 0, clean: 0, best: 0, bumps: 0, lost: 0, placed: 0, list: [], since: 0, end: null, sail: 0,
    // The raft.
    round: 0, height: 0, tower: 0, wait: 0, spare: 3, fetch: 0, flush: 0,
  }
  let called = 0, last = null, bumped = 0, hurt = 0, gust = 0, gustTo = 0, gustIn = 0
  const shift = () => shifts[s.shift], level = () => classes[s.level]
  const say = (text, more, kind = 'good') => tell('say', { text, more, kind })
  const rules = {
    state: s,
    /** The container that is worked on now, and where it goes. */
    get move() {
      return s.moves[s.next]
    },
    begin(mode, shiftOf, levelOf) {
      stow.clear()
      Object.assign(s, { mode, shift: shiftOf, level: levelOf, scene: 'work', moves: [], next: 0, time: 0, pay: 0, clean: 0, best: 0, bumps: 0, lost: 0, placed: 0, list: [], since: 0, end: null, sail: 0, round: 0, height: 0, tower: 0, wait: 0, spare: 3, fetch: 0, flush: 0 })
      called = bumped = hurt = gust = gustTo = gustIn = 0
      last = null
      crane.calm = level().calm
      stow.assist = level().assist
      if (mode === 'raft') {
        stow.ship.away = 400
        stow.raft.on = true
        stow.raft.away = 0
        raftSwell()
        crane.place(0, 2, 11)
        stow.hang(box_())
        say('Raft 1', 'Stack five boxes', 'plain')
        return
      }
      const { aboard, moves, time } = shift()
      s.limit = Math.round(time * level().time)
      for (const a of aboard) stow.add(a)
      s.moves = moves.map((m) => ({ ...m, cargo: stow.add({ kind: m.kind, brand: m.brand, mass: m.mass, slot: m.from ?? null }), done: false }))
      stow.level()
      crane.place(0, 1, 9)
      call()
    },
    /** What `stow` tells. */
    hear(what, data) {
      if (s.scene !== 'work') return
      heard[what]?.(data)
    },
    /** A container on the ropes has hit something: how fast, and whether from the side. */
    bump(speed, side) {
      if (s.scene !== 'work' || !stow.hung || bumped > 0) return
      const fragile = stow.hung.kind === 'tank'
      if (speed < (fragile ? 1.1 : side ? 1.5 : 3)) return
      bumped = 0.9
      s.bumps++
      hurt++
      const cost = Math.min(400, Math.round((speed * (fragile ? 90 : 45)) / 10) * 10)
      s.pay = Math.max(0, s.pay - cost)
      if (s.clean > 2) say('Clean run over', '', 'bad')
      s.clean = 0
      say(fragile ? 'Mind the tank' : 'Bump', '\u2212' + cost, 'bad')
      tell('bump', { speed })
    },
    /** The driver lets go. */
    release() {
      if (s.scene === 'work' && stow.hung) stow.release()
    },
    /** Where the demo player should go. */
    goal() {
      if (s.mode === 'raft') {
        if (!stow.hung) return null
        const n = stow.near
        return n ? { x: n.x, z: n.z, base: n.base } : null
      }
      const m = rules.move
      if (!m) return null
      if (stow.hung) {
        if (!m.from) {
          const [x, , z] = placeOf(m.to)
          return { x, z, base: hold.base + m.to.tier * box[1] - stow.ship.sink }
        }
        const t = stow.standing
        return t && t.cargo === null ? { x: t.x, z: lane.z, base: lane.bed } : null
      }
      const at = tell('where', m.cargo)
      return at ?? null
    },
    step(dt) {
      if (s.scene === 'idle') return
      bumped -= dt
      blow(dt)
      if (s.scene === 'sail') {
        s.sail += dt
        if (s.mode === 'ship' && s.sail > 2.2) stow.ship.away += Math.min(5, (s.sail - 2.2) * 0.9) * dt
        return
      }
      s.time += dt
      s.since += dt
      if (s.mode === 'raft') return raft(dt)
      const m = rules.move
      if (m) call()
      if (s.time >= s.limit) finish('late')
    },
  }
  function box_() {
    // Bodies are used again when their containers have gone.
    const old = stow.cargo.findIndex((c) => c.place === 'gone'), mass = 8 + Math.floor(Math.random() * 9), brand = Math.floor(Math.random() * 8)
    if (old >= 0) return Object.assign(stow.cargo[old], { kind: 'dry', brand, mass, place: 'away', lying: false, counted: false, clock: 0, up: false })
    return stow.add({ brand, mass })
  }
  function raftSwell() {
    stow.ship.sway = 0.35 + 0.35 * s.round
  }
  /** Keeps a truck under the crane: with the next container, or empty for one that comes off. */
  function call() {
    if (called >= s.moves.length || called > s.next + 1) return
    const m = s.moves[called]
    // The truck of the move before must have its container first.
    if (called > s.next && (!stow.hung || !stow.hung.up || rules.move.from)) return
    if (stow.call(m.from ? null : m.cargo)) called++
  }
  function advance(delay) {
    const m = s.moves[s.next]
    if (m) m.done = true
    s.next++
    s.since = -(delay ?? 0)
    hurt = 0
    if (s.next >= s.moves.length) finish('done')
    else call()
  }
  /** The place of a later container may be taken by one that went astray. */
  function replan() {
    const wanted = new Set()
    for (const m of s.moves.slice(s.next + 1)) if (m.to) {
      const ok = (slot) => !wanted.has(keyOf(slot)) && !stow.taken.has(keyOf(slot)) && (!slot.tier || stow.taken.has(keyOf({ ...slot, tier: slot.tier - 1 })) || wanted.has(keyOf({ ...slot, tier: slot.tier - 1 })))
      if (!ok(m.to)) {
        let best = null
        for (let bay = 0; bay < 3; bay++) for (let row = 0; row < 5; row++) for (let tier = 0; tier < hold.tiers; tier++) {
          const slot = { bay, row, tier }, far = Math.abs(bay - m.to.bay) * 3 + Math.abs(row - m.to.row) + Math.abs(tier - m.to.tier)
          if (ok(slot) && (!best || far < best.far)) best = { slot, far }
        }
        if (best) m.to = best.slot
      }
      wanted.add(keyOf(m.to))
    }
  }
  const heard = {
    grab({ cargo }) {
      tell('grabbed', cargo)
      if (s.mode === 'ship' && cargo !== rules.move?.cargo) say('Not that one', 'Put it back', 'bad')
    },
    up({ cargo }) {
      // The truck goes as soon as its container is off.
      const m = rules.move
      if (m && !m.from && m.cargo === cargo) for (const t of stow.trucks) if (t.state === 'stand' && t.cargo === null) stow.send(t)
    },
    lock({ cargo, far, hit, slot, truck }) {
      const m = rules.move
      if (!m || cargo !== m.cargo) {
        if (slot) replan()
        return
      }
      if (m.from && slot) return
      const right = m.from ? !!truck : slot && keyOf(slot) === keyOf(m.to)
      if (!m.from && truck) {
        // Back on a truck, which is a pity but no harm.
        return
      }
      const notes = [], worth = m.kind === 'tank' ? 2000 : m.kind === 'cold' ? 1500 : 1000, quick = Math.round(clamp((55 - s.since) / 37, 0, 1) * 50) * 10
      let pay = worth + quick
      if (quick > 250) notes.push('Quick')
      if (far < 0.12) {
        pay += 200
        notes.push('Spot on')
      }
      if (hit < touch.soft) {
        pay += 200
        notes.push('Soft')
      } else if (hit > touch.hard) {
        pay -= Math.min(600, Math.round((hit - touch.hard) * 30) * 10)
        notes.push('Hard landing')
        s.bumps++
        hurt++
      }
      if (!right) {
        pay *= 0.5
        notes.push('Wrong place')
      }
      const clean = right && !hurt
      s.clean = clean ? s.clean + 1 : 0
      s.best = Math.max(s.best, s.clean)
      const more = clean ? Math.min(5, s.clean - 1) : 0
      pay = Math.round((pay * (1 + more * 0.1) * level().pay) / 10) * 10
      s.pay += pay
      s.placed++
      m.to = slot ?? null
      if (more) notes.push(s.clean + ' clean')
      s.list.push({ pay, notes })
      say('+' + thousands(pay), notes.join(', '), clean ? 'good' : 'plain')
      tell('placed', { cargo, clean, hit, slot })
      if (truck) stow.send(truck)
      if (slot) replan()
      advance()
    },
    drop({ cargo, high }) {
      last = cargo
      if (s.mode === 'raft') {
        s.wait = 0
        s.fetch = 1
      } else if (high > 1) say('Dropped', '', 'bad')
    },
    lies({ cargo }) {
      if (s.mode === 'raft') landed(cargo)
      else if (cargo.place === 'loose') say('Not locked', 'Lift it and set it down on its place', 'plain')
    },
    lost({ cargo, why }) {
      s.lost++
      s.clean = 0
      if (s.mode === 'raft') {
        s.spare = Math.max(0, s.spare - 1)
        say({ sea: 'Overboard', quay: 'Beside the raft' }[why] ?? 'Fallen over', s.spare ? s.spare + ' left to lose' : '', 'bad')
        if (cargo.counted) s.height = Math.max(0, s.height - 1)
        if (!s.spare) finish('lost')
        return
      }
      const cost = cargo.kind === 'tank' ? 1500 : 800
      s.pay = Math.max(0, s.pay - cost)
      say(why === 'sea' ? 'Overboard' : 'Wrecked', '\u2212' + thousands(cost), 'bad')
      const m = rules.move
      if (m?.cargo === cargo) {
        for (const t of stow.trucks) if (m.from && t.state === 'stand') stow.send(t)
        advance(1)
      }
    },
  }
  /** A container has come to rest, on the raft or beside it. */
  function landed(c) {
    if (c.counted) return
    c.counted = true
    if (!stow.aboard(c)) {
      heard.lost({ cargo: Object.assign(c, { counted: false, place: 'wreck' }), why: 'quay' })
      return
    }
    s.height++
    s.tower++
    const n = c.under ?? 0, flush = n < 0.16
    s.flush = flush ? s.flush + 1 : 0
    const pay = Math.round(((300 + s.height * 100 + s.round * 100 + (flush ? 200 * Math.min(5, s.flush) : 0)) * level().pay) / 10) * 10
    s.pay += pay
    s.placed++
    say('+' + thousands(pay), flush ? (s.flush > 1 ? 'Flush, ' + s.flush + ' in a row' : 'Flush') : s.height + ' high', flush ? 'good' : 'plain')
    tell('placed', { cargo: c, clean: flush, hit: 1 })
    // The lower ones are lashed down, so that only the top may slide.
    const loose = stow.cargo.filter((a) => a.place === 'loose' && a.counted)
    for (const a of loose.slice(0, -2)) stow.fasten(a)
    if (s.height >= float_.high) {
      for (const a of loose) if (a.place === 'loose') stow.fasten(a)
      s.pay += 1000 + 500 * s.round
      say('Raft ' + (s.round + 1) + ' is full', '+' + thousands(1000 + 500 * s.round))
      tell('raft', {})
      Object.assign(stow.raft, { on: false, away: 0.01 })
      s.round++
      s.height = 0
      s.fetch = 3
    }
  }
  function raft(dt) {
    const { raft: r } = stow
    if (!r.on && r.away > 60) {
      for (const c of stow.cargo) if (c.place === 'raft') stow.gone(c)
      Object.assign(r, { on: true, away: 48, tip: 0, lean: 0, vTip: 0, vLean: 0, sink: 0 })
      raftSwell()
    }
    if (stow.hung) {
      // How far from the one below it stands is measured when it is let go.
      stow.hung.under = stow.near?.far ?? 0
      return
    }
    s.wait += dt
    const calm = !last || last.place !== 'loose' || last.lying
    if (calm && s.fetch < 2 && s.wait > 0.5) s.fetch = 2
    if (s.fetch === 3 && r.on && r.away < 3) s.fetch = 2
    if (s.fetch >= 2 && crane.z > 4.4 && crane.foot > 10.4 && (s.fetch === 2)) {
      s.fetch = 0
      stow.hang(box_())
    }
  }
  /** Whether the crane runs by itself, to fetch the next container for the raft. */
  rules.fetching = () => s.mode === 'raft' && s.scene === 'work' && !stow.hung && s.fetch > 0
  function finish(end) {
    if (s.scene !== 'work') return
    Object.assign(s, { scene: 'sail', end, sail: 0 })
    if (s.mode === 'ship') {
      const lean = Math.abs(stow.ship.heel) * 57.3, left = Math.max(0, Math.floor(s.limit - s.time)), over = []
      if (end === 'done') {
        over.push(['Time in hand', left * 10])
        over.push([lean < 0.7 ? 'Even keel' : 'Nearly level', lean < 0.7 ? 1000 : lean < 1.4 ? 400 : 0])
        if (!s.bumps && !s.lost) over.push(['Not a scratch', 1500])
      } else over.push(['Left on the quay', -600 * (s.moves.length - s.next)])
      s.over = over.filter(([, n]) => n)
      s.pay = Math.max(0, s.pay + over.reduce((n, [, v]) => n + v, 0))
      for (const t of stow.trucks) stow.send(t)
    } else s.over = []
    tell('end', { end })
  }
  function blow(dt) {
    const w = s.mode === 'raft' ? Math.min(2, s.round * 0.5) : shift().wind
    gustIn -= dt
    if (gustIn <= 0) {
      gustIn = 2.5 + Math.random() * 4
      gustTo = w * level().wind * (Math.random() < 0.35 ? 0.2 : 0.5 + Math.random() * 0.7) * (Math.random() < 0.8 ? 1 : -0.5)
    }
    gust += (gustTo - gust) * Math.min(1, dt * 0.9)
    // Along the quay, and a little onto the land.
    crane.wind.x = gust * 8.5
    crane.wind.z = gust * 3
    s.gust = gust
  }
  return rules
}
/** Gold, silver or bronze for the pay of a finished shift. */
export const goals = [[14500, 11500, 7500], [22500, 17500, 11000], [28000, 21500, 13500]]
export const medalOf = (shift, pay) => goals[shift].findIndex((n) => pay >= n)
