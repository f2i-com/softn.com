import * as THREE from 'three'
import { box, crane as frame, hold, keyOf, lane, placeOf, quay, raft as float_, ship as hull } from './harbour.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), hidden = [0, -60, 0]
const p = new THREE.Vector3(), q = new THREE.Quaternion(), side = new THREE.Vector3(), euler = new THREE.Euler()
/** How far a container leans, from 0 upright to 2 on its head. */
const lean = (o) => 1 - side.set(0, 1, 0).applyQuaternion(o.quaternion).y

/**
 * The ship, the trucks and every container. A container is one of two bodies: `cargo-` while it hangs,
 * falls or lies loose, and `set-` while it is locked to the ship or a truck and moves with it.
 * `tell(what, data)` hears of everything that happens.
 */
export function makeStow(game, crane, tell) {
  const { objects, physics } = game, get = (id) => objects.get(id)
  const most = game.project.nodes.filter((n) => n.id.startsWith('cargo-')).length
  const ship = {
    heel: 0, trim: 0, sink: 0, vHeel: 0, vTrim: 0, vSink: 0, sway: 0, away: 0, clock: 0,
    position: new THREE.Vector3(), quaternion: new THREE.Quaternion(),
    /** From a place on the ship at rest to where it is now. */
    out: (v) => v.sub(pivot).applyQuaternion(ship.quaternion).add(pivot).add(ship.position),
    in: (v) => v.sub(ship.position).sub(pivot).applyQuaternion(q.copy(ship.quaternion).invert()).add(pivot),
  }
  const pivot = new THREE.Vector3(0, quay.water, hull.z)
  const trucks = [0, 1].map((i) => ({ i, x: lane.from, v: 0, to: null, stop: 0, state: 'away', cargo: null, turn: 0 }))
  const raft = { on: false, away: 0, tip: 0, lean: 0, vTip: 0, vLean: 0, sink: 0, position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }
  const stow = {
    cargo: [], ship, trucks, raft,
    /** What hangs on the crane, and the place that it would go to if it were let down now. */
    hung: null, near: null, armed: true, assist: 0.5,
    /** Which places of the ship are taken: the number of the container for each key. */
    taken: new Map(),
    clear() {
      for (let i = 0; i < most; i++) for (const kind of ['cargo-', 'set-']) hide(kind + i)
      for (const t of trucks) Object.assign(t, { x: lane.from, v: 0, state: 'away', cargo: null })
      Object.assign(ship, { heel: 0, trim: 0, sink: 0, vHeel: 0, vTrim: 0, vSink: 0, away: 0 })
      Object.assign(raft, { on: false, away: 0, tip: 0, lean: 0, vTip: 0, vLean: 0, sink: 0 })
      Object.assign(stow, { cargo: [], hung: null, near: null, armed: true, ballast: { heel: 0, trim: 0, sink: 0 } })
      stow.taken.clear()
      if (crane.body !== 'feeler') {
        const { x, y, z } = crane.object.position
        get(crane.body).visible = false
        crane.body = 'feeler'
        crane.high = frame.spreader
        crane.mass = 2
        get('feeler').position.set(x, y, z)
        get('feeler').visible = true
      }
    },
    /** One more container: { kind, brand, mass, slot }. With a slot it is aboard already. */
    add(what) {
      const i = stow.cargo.length, c = { i, kind: 'dry', brand: 0, mass: 12, place: 'away', slot: null, fixed: false, clock: 0, ...what }
      stow.cargo.push(c)
      if (c.slot) {
        c.place = 'ship'
        stow.taken.set(keyOf(c.slot), i)
        get('set-' + i).visible = true
      }
      return c
    },
    /** The ship lies level with what is aboard now. */
    level() {
      stow.ballast = weight()
    },
    /** A new container on the ropes, without a truck. */
    hang(c) {
      const { x, y, z } = crane.object.position, o = get('cargo-' + c.i)
      o.position.set(x, y + crane.high / 2 - frame.spreader - box[1] / 2, z)
      o.quaternion.identity()
      Object.assign(c, { place: 'hook', up: true })
      crane.take('cargo-' + c.i, c.mass)
      stow.hung = c
    },
    free: (slot) => !stow.taken.has(keyOf(slot)) && (!slot.tier || stow.taken.has(keyOf({ ...slot, tier: slot.tier - 1 }))),
    /** Whether nothing stands on it. */
    open: (c) => c.place !== 'ship' || !stow.taken.has(keyOf({ ...c.slot, tier: c.slot.tier + 1 })),
    /** A truck drives in, with a container or to fetch one. Says which, or nothing while both are busy. */
    call(cargo) {
      const t = trucks.find((a) => a.state === 'away')
      if (!t) return null
      Object.assign(t, { x: lane.from, v: 9, state: 'in', stop: (Math.random() - 0.5) * 1.6, cargo: cargo ? cargo.i : null })
      if (cargo) {
        cargo.place = 'truck'
        get('set-' + cargo.i).visible = true
      }
      tell('truck', t)
      return t
    },
    /** Takes a container out of the game. */
    gone(c) {
      c.place = 'gone'
      hide('set-' + c.i)
      hide('cargo-' + c.i)
    },
    /** Where the spreader must go for a container: { x, z, base }, once it can be taken. */
    where(c) {
      if (!ready().includes(c)) return null
      const a = get((c.place === 'loose' ? 'cargo-' : 'set-') + c.i).position
      return { x: a.x, z: a.z, base: a.y + box[1] / 2 }
    },
    send(t) {
      if (t.state === 'in' || t.state === 'stand') t.state = 'out'
    },
    /** The truck under the crane, when it stands. */
    get standing() {
      return trucks.find((t) => t.state === 'stand')
    },
    /** Lets go of what hangs on the crane. */
    release() {
      const c = stow.hung
      if (!c) return
      const { near } = stow, o = get('cargo-' + c.i), slow = crane.slack > 0.08
      stow.hung = null
      stow.armed = false
      crane.take('feeler', 2)
      if (slow && near && !near.raft && near.far < 0.42 && lean(o) < 0.01) return lock(c, near)
      crane.drop('cargo-' + c.i)
      c.place = 'loose'
      c.clock = 0
      tell('drop', { cargo: c, high: o.position.y - box[1] / 2 - under(o) })
    },
    step(dt) {
      ship.clock += dt
      const now = weight(), { ballast } = stow, heel = now.heel - ballast.heel, trim = now.trim - ballast.trim, sink = now.sink - ballast.sink
      // It gives way slowly and swings a little past.
      const swing = (value, speed, to) => {
        ship[speed] += ((to - ship[value]) * 2.6 - ship[speed] * 1.1) * dt
        ship[value] += ship[speed] * dt
      }
      swing('heel', 'vHeel', heel / 5200)
      swing('trim', 'vTrim', -trim / 30000)
      swing('sink', 'vSink', sink / 900)
      const w = ship.sway, t = ship.clock
      euler.set(ship.heel + w * (0.016 * Math.sin(t * 0.83) + 0.005 * Math.sin(t * 1.37 + 1)), 0, ship.trim + w * 0.003 * Math.sin(t * 0.61 + 2))
      ship.quaternion.setFromEuler(euler)
      ship.position.set(ship.away, -ship.sink + (0.03 + w * 0.12) * Math.sin(t * 0.71), 0)
      for (const id of ['ship', 'aft', 'fore']) {
        const o = get(id)
        if (!o) continue
        o.position.copy(ship.out(p.fromArray(home[id])))
        o.quaternion.copy(ship.quaternion)
      }
      if (raft.on || raft.away) floatRaft(dt)
      for (const truck of trucks) drive(truck, dt)
      for (const c of stow.cargo) carry(c, dt)
      hook()
    },
  }
  const home = Object.fromEntries(game.project.nodes.filter((n) => ['ship', 'aft', 'fore'].includes(n.id)).map((n) => [n.id, n.position]))
  function weight() {
    const all = { heel: 0, trim: 0, sink: 0 }
    for (const c of stow.cargo) if (c.place === 'ship') {
      const [x, , z] = placeOf(c.slot)
      all.heel += c.mass * (z - hull.z)
      all.trim += c.mass * x
      all.sink += c.mass
    }
    return all
  }
  /** The raft leans to where its load is. The higher the load, the more it leans. */
  function floatRaft(dt) {
    let tip = 0, lean = 0, all = 0
    for (const c of stow.cargo) if (c.place === 'raft' || (c.place === 'loose' && c.lying)) {
      const o = get((c.place === 'raft' ? 'set-' : 'cargo-') + c.i), high = 1 + 0.12 * Math.max(0, o.position.y - quay.water)
      tip += c.mass * (o.position.z - float_.z) * high
      lean += c.mass * o.position.x * high
      all += c.mass
    }
    const w = ship.sway, t = ship.clock, spring = (k, v, to) => {
      raft[v] += ((to - raft[k]) * 3 - raft[v] * 1.4) * dt
      raft[k] += raft[v] * dt
    }
    spring('tip', 'vTip', tip / 1500)
    spring('lean', 'vLean', -lean / 2600)
    raft.sink += (all / 380 - raft.sink) * Math.min(1, dt * 1.5)
    if (raft.on) raft.away += (0 - raft.away) * Math.min(1, dt * 1.6)
    else raft.away += dt * (4 + raft.away * 0.35)
    euler.set(raft.tip + 0.014 * w * Math.sin(t * 0.9), 0, raft.lean + 0.009 * w * Math.sin(t * 0.67 + 1))
    raft.quaternion.setFromEuler(euler)
    raft.position.set(-raft.away, float_.deck - raft.sink + 0.05 * w * Math.sin(t * 1.1), float_.z)
    const o = get('raft')
    o.visible = raft.away < 70
    o.position.copy(raft.position)
    o.quaternion.copy(raft.quaternion)
  }
  /** Whether a loose container stands on the raft, or on others there. */
  stow.aboard = (c) => {
    const o = p.copy(get('cargo-' + c.i).position).sub(raft.position)
    return Math.abs(o.x) < float_.long / 2 && Math.abs(o.z) < float_.wide / 2 && o.y > 0
  }
  /** What has come to rest on the raft goes with it from now on. */
  stow.fasten = (c) => {
    const o = get('cargo-' + c.i), back = q.copy(raft.quaternion).invert()
    c.rel = { p: o.position.clone().sub(raft.position).applyQuaternion(back), q: o.quaternion.clone().premultiply(back) }
    c.place = 'raft'
    hide('cargo-' + c.i)
    get('set-' + c.i).visible = true
    carry(c, 0)
  }
  function hide(id) {
    const o = get(id)
    o.visible = false
    o.position.fromArray(hidden)
    o.quaternion.identity()
  }
  /** The height of what is below a container. */
  function under(o) {
    const hit = physics.raycast([o.position.x, o.position.y - box[1] / 2 - 0.05, o.position.z], [0, -1, 0], 60, { ignore: 'cargo-' + (stow.hung?.i ?? '') })
    return Math.max(quay.water, hit?.point[1] ?? quay.water)
  }
  function drive(t, dt) {
    const o = get('truck-' + t.i)
    o.visible = t.state !== 'away'
    if (!o.visible) return
    if (t.state === 'in') {
      // Another truck may still stand there.
      const busy = trucks.some((a) => a !== t && (a.state === 'stand' || (a.state === 'out' && a.x > -13))), stop = busy ? lane.wait + 4 : t.stop
      const left = t.x - stop, wish = clamp(Math.sqrt(Math.max(0, 2 * 3.1 * left)), 0, 10)
      t.v += clamp(wish - t.v, -9 * dt, 4 * dt)
      if (left < 0.03 && !busy) {
        t.v = 0
        t.state = 'stand'
        tell('stand', t)
      }
    } else if (t.state === 'out') {
      t.v = Math.min(11, t.v + 3.2 * dt)
      if (t.x < lane.to) {
        t.state = 'away'
        const c = stow.cargo[t.cargo]
        if (c?.place === 'truck') {
          c.place = 'gone'
          hide('set-' + c.i)
        }
        t.cargo = null
        o.visible = false
        return
      }
    }
    t.x -= t.v * dt
    t.turn += (t.v * dt) / 0.52
    o.position.set(t.x, 0, lane.z)
  }
  function carry(c, dt) {
    const set = get('set-' + c.i)
    if (c.place === 'ship') {
      set.position.copy(ship.out(p.fromArray(placeOf(c.slot))))
      set.quaternion.copy(ship.quaternion)
    } else if (c.place === 'raft') {
      set.position.copy(p.copy(c.rel.p).applyQuaternion(raft.quaternion).add(raft.position))
      set.quaternion.copy(raft.quaternion).multiply(c.rel.q)
    } else if (c.place === 'truck') {
      const t = trucks.find((a) => a.cargo === c.i)
      if (t) set.position.set(t.x, lane.bed + box[1] / 2, lane.z)
    } else if (c.place === 'sea') {
      // It floats low, turns, and goes down in the end.
      c.clock += dt
      const down = Math.max(0, c.clock - 9) * 0.35, wave = Math.sin(c.clock * 1.4 + c.i)
      set.position.set(c.x + c.clock * 0.22, quay.water - 0.35 - Math.exp(-c.clock * 1.6) * 2.2 * Math.cos(c.clock * 2.4) + wave * 0.1 - down, c.z)
      set.quaternion.setFromEuler(euler.set(0.16 * Math.sin(c.clock * 0.9) + c.tip * Math.min(1, c.clock / 3), c.yaw + c.clock * 0.03, 0.1 + 0.07 * Math.sin(c.clock * 1.1) + down * 0.12))
      if (down > 4) {
        c.place = 'gone'
        hide('set-' + c.i)
      }
    } else if (c.place === 'loose') {
      const o = get('cargo-' + c.i), v = physics.velocity('cargo-' + c.i) ?? [0, 0, 0]
      if (o.position.y < quay.water + 0.5) {
        const { x, y, z } = o.position, turn = euler.setFromQuaternion(o.quaternion, 'YXZ')
        Object.assign(c, { place: 'sea', clock: 0, x, z, yaw: turn.y, tip: clamp(turn.x, -0.5, 0.5) })
        hide('cargo-' + c.i)
        set.visible = true
        set.position.set(x, y, z)
        tell('splash', { cargo: c, x, z, fast: Math.hypot(...v) })
        tell('lost', { cargo: c, why: 'sea' })
        return
      }
      const quiet = Math.hypot(...v) < 0.12
      c.clock = quiet ? c.clock + dt : 0
      // Nothing can lift one that has fallen over.
      if (lean(o) > 0.15 && c.clock > 1.6) {
        c.place = 'wreck'
        tell('lost', { cargo: c, why: 'over' })
      } else if (c.clock > 0.5 && !c.lying) {
        c.lying = true
        tell('lies', { cargo: c })
      }
    }
  }
  /** The place that a container is closest to: { slot or truck, x, z, base, far, gap }. */
  function closest(o) {
    let best = null
    if (raft.on) {
      let top = null
      for (const c of stow.cargo) if (c.place === 'raft' || (c.place === 'loose' && c.lying)) {
        const a = get((c.place === 'raft' ? 'set-' : 'cargo-') + c.i)
        if (!top || a.position.y > top.y) top = a.position
      }
      const at = top ?? raft.position, base = top ? top.y + box[1] / 2 : raft.position.y
      return { x: at.x, z: at.z, base, far: Math.hypot(at.x - o.position.x, at.z - o.position.z), gap: o.position.y - box[1] / 2 - base, raft: true }
    }
    const look = (at, base, more) => {
      const dx = at.x - o.position.x, dz = at.z - o.position.z, far = Math.hypot(dx, dz)
      if (far < 2.2 && (!best || far < best.far)) best = { x: at.x, z: at.z, base, far, gap: o.position.y - box[1] / 2 - base, ...more }
    }
    for (let bay = 0; bay < hold.bays.length; bay++) for (let row = 0; row < hold.rows.length; row++) for (let tier = 0; tier < hold.tiers; tier++) {
      const slot = { bay, row, tier }
      if (!stow.free(slot)) continue
      ship.out(p.fromArray(placeOf(slot)))
      look(p, p.y - box[1] / 2, { slot })
    }
    const t = stow.standing
    if (t && t.cargo === null) look({ x: t.x, z: lane.z }, lane.bed, { truck: t })
    return best
  }
  function lock(c, near) {
    const o = get('cargo-' + c.i), report = { cargo: c, far: near.far, hit: crane.hit, slot: near.slot, truck: near.truck }
    report.hit = stow.hit
    hide('cargo-' + c.i)
    get('set-' + c.i).visible = true
    if (near.slot) {
      Object.assign(c, { place: 'ship', slot: near.slot })
      stow.taken.set(keyOf(near.slot), c.i)
      // The ship feels a hard landing.
      ship.vHeel += (stow.hit * c.mass * (placeOf(near.slot)[2] - hull.z)) / 26000
    } else {
      c.place = 'truck'
      near.truck.cargo = c.i
    }
    carry(c, 0)
    void o
    tell('lock', report)
  }
  /** Which containers the spreader could take now. */
  const ready = () => stow.cargo.filter((c) => !c.fixed && ((c.place === 'truck' && stow.standing?.cargo === c.i) || (c.place === 'ship' && stow.open(c)) || (c.place === 'loose' && c.lying)))
  function hook() {
    const o = crane.object
    if (stow.hung) {
      stow.near = closest(o)
      if (crane.slack && !stow.was) stow.hit = crane.hit
      stow.was = crane.slack > 0
      if (o.position.y > (stow.lifted ?? 0) + 1.2 && !stow.hung.up) {
        stow.hung.up = true
        tell('up', { cargo: stow.hung })
      }
      return
    }
    stow.was = false
    let best = null
    const foot = o.position.y - crane.high / 2
    for (const c of ready()) {
      const a = get((c.place === 'loose' ? 'cargo-' : 'set-') + c.i), far = Math.hypot(a.position.x - o.position.x, a.position.z - o.position.z)
      if (far < 2.4 && (!best || far < best.far)) best = { cargo: c, x: a.position.x, z: a.position.z, base: a.position.y + box[1] / 2, far, gap: foot - a.position.y - box[1] / 2 }
    }
    stow.near = best
    // After it has let go it must rise before it takes hold again.
    if (!stow.armed) {
      if (!best || best.gap > 0.9 || best.far > 1.6) stow.armed = true
      return
    }
    if (best && crane.slack > 0.12 && best.far < 0.5 && best.gap < 0.2) grab(best.cargo)
  }
  function grab(c) {
    const from = get('set-' + c.i), to = get('cargo-' + c.i), was = c.place
    if (was !== 'loose') {
      to.position.copy(from.position)
      to.quaternion.copy(from.quaternion)
      hide('set-' + c.i)
    }
    if (was === 'ship') stow.taken.delete(keyOf(c.slot))
    if (was === 'truck') stow.standing.cargo = null
    Object.assign(c, { place: 'hook', slot: null, lying: false, up: false })
    crane.take('cargo-' + c.i, c.mass)
    stow.hung = c
    stow.lifted = to.position.y
    tell('grab', { cargo: c, from: was })
  }
  /** Where the load is led to when it is close, for `crane.step`. */
  stow.guide = () => {
    const n = stow.near
    if (n?.raft) return undefined
    if (!n || (!stow.hung && !stow.armed)) return undefined
    const reach = 0.7 + stow.assist, near = clamp(1 - n.far / reach, 0, 1) * clamp(1 - (n.gap - 0.15) / (0.8 + stow.assist), 0, 1)
    return { x: n.x, z: n.z, near: Math.min(1, near * 1.6) }
  }
  return stow
}
