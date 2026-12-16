import { X, Z, clamp } from './camera.js'
import { PAD } from './scenario.js'
import { route } from './routes.js'

const unit = (n) => clamp(n, 0, 1)
const smooth = (n) => unit(n) ** 2 * (3 - 2 * unit(n))
const yaw = (step) => (step === 1 ? 0 : step === -1 ? Math.PI : step > 0 ? -Math.PI / 2 : Math.PI / 2)

// Convert Studio's flat, individually editable parts into local articulation
// pivots once per restart. The SDK resets all world transforms before start.
function link(parent, part, x, y) {
  if (part.parent !== parent) parent.add(part)
  part.position.set(x, y, 0)
  part.visible = true
}
function rig(get, id) {
  const body = get(id),
    front = get(id + 'F'),
    rear = get(id + 'R')
  const tray = get(id + 'T'),
    ore = get(id + 'L')
  link(body, front, 0.55, 0.24)
  link(body, rear, -0.55, 0.24)
  link(body, tray, -0.84, 0.5)
  link(tray, ore, 0, 0.09)
  return { body, front, rear, tray, ore }
}

const bays = [PAD - 32, PAD + 32, PAD - 31, PAD + 33, PAD - 33, PAD + 31, PAD - 64, PAD + 64]
function parking(s, t) {
  if (s.trucks.length === 1 || (t.mode !== 'park' && s.tick === t.start + t.lastCycle)) return PAD
  // H01 can remain on the pad while the entire fleet is parked. Empty
  // trucks pull aside when there are still incoming loads. A newly built
  // generator on a painted bay sends the vehicle to a spare space.
  let index = 0
  const allHome = s.trucks.every((u) => u.phase === 'idle')
  if (allHome && t.id === 'H01') return PAD
  for (const u of s.trucks) {
    if (u === t) break
    if (u.phase === 'idle' && (!allHome || u.id !== 'H01')) index++
  }
  for (const i of bays) if (s.roads[i] && index-- === 0) return i
  return PAD
}

// A queue is logically on its pad. Visually, join the tail as soon as the
// inbound truck reaches that road, before it could drive through the line.
function stagingSlot(s, t, port, remaining) {
  if (remaining > 3) return 0
  let count = 0,
    occupied = false
  for (const other of s.trucks) {
    if (other === t || other.cell !== port) continue
    if (other.phase === 'load' || other.phase === 'unload') occupied = true
    if (other.queue && (!t.queue || other.queue < t.queue)) count++
  }
  // Leave the turnaround clear until the hopper accepts the load.
  if (t.queue || occupied || count || (port === PAD && s.raw + t.cargo > 24)) count++
  return count >= remaining ? count : 0
}

function pose(rig, t, s, fraction) {
  const { body, front, rear, tray, ore } = rig
  const travel = t.cell !== t.next
  const unload = t.phase === 'unload'
  const eta = t.powered && (!unload || s.power.depot) ? fraction : 0
  const along = travel ? (t.progress + eta) / 5 : 0
  const dx = X(t.next) - X(t.cell),
    dz = Z(t.next) - Z(t.cell)
  let x = X(t.cell) + dx * along,
    z = Z(t.cell) + dz * along
  const shared = s.trucks.length > 1
  let angle = yaw(t.heading),
    lane = shared ? 0.48 : 0
  const port = t.path[t.path.length - 1]
  const slot = shared && (t.queue || travel) ? stagingSlot(s, t, port, t.path.length - 1 - along) : 0
  if (slot) {
    const path = port === PAD ? route(s, PAD, t.pad) : route(s, port, PAD)
    if (path[slot] !== undefined) {
      angle = yaw(path[slot - 1] - path[slot])
      x = X(path[slot]) + Math.sin(angle) * lane
      z = Z(path[slot]) + Math.cos(angle) * lane
    }
  } else if (travel) {
    // Right-hand running, the last part of a turn aims at the next road.
    if (t.path.length > 2) {
      const nextAngle = yaw(t.path[2] - t.next)
      const delta = nextAngle - angle
      angle += Math.atan2(Math.sin(delta), Math.cos(delta)) * smooth((along - 0.48) * 2)
    } else {
      lane *= 1 - smooth(along)
      if (t.next === PAD) angle *= 1 - smooth(along)
    }
    if (t.cell === PAD) lane *= smooth(along)
    x += Math.sin(angle) * lane
    z += Math.cos(angle) * lane
  } else if (t.phase === 'idle' || unload || t.phase === 'unloadQueue') {
    angle = 0
    const bay = t.phase === 'idle' ? parking(s, t) : PAD
    x = X(bay)
    z = Z(bay)
  } else if (t.phase === 'load') angle += Math.PI * smooth((t.timer + eta - 18) / 12)

  // Advancing one FIFO slot is instant in the economy but takes a few
  // tenths of a second on screen. Use simulation time so pausing freezes
  // the wheels too. A fresh or restored state starts directly in position.
  const now = s.tick + fraction,
    dt = now - rig.at
  if (rig.truck === t && dt >= 0) {
    const distance = Math.hypot(x - body.position.x, z - body.position.z)
    const delta = angle - body.rotation.y
    const blend = distance ? Math.min(1, (dt * 0.65) / distance) : 1
    x = body.position.x + (x - body.position.x) * blend
    z = body.position.z + (z - body.position.z) * blend
    angle = body.rotation.y + clamp(Math.atan2(Math.sin(delta), Math.cos(delta)), -dt * 0.77, dt * 0.77)
    front.rotation.z -= (distance * blend) / 0.24
  } else front.rotation.z = (-(t.stats.moving + (travel ? eta : 0)) * 0.4) / 0.24
  rig.at = now
  rig.truck = t
  body.position.set(x, 0.023, z)
  body.rotation.y = angle
  body.scale.z = shared ? 0.875 : 1
  rear.rotation.z = front.rotation.z
  const lift = unload ? (t.timer + eta) / 20 : 0
  tray.rotation.z = 0.87 * (smooth(lift * 2.5) - smooth((lift - 0.69) * 3.22))
  const load = t.phase === 'load' ? t.reserved * smooth((t.timer + eta) / 27) : t.cargo
  const amount = load * (1 - smooth((lift - 0.35) * 3))
  ore.visible = amount > 0.05
  ore.scale.y = 0.37 + amount * 0.17
  ore.position.x = -0.24 * smooth((lift - 0.35) * 3)
}

export function machinery(game) {
  const get = (id) => game.objects.get(id)
  const fleet = {}
  const ids = ['H01', 'H02', 'H03']
  const sets = Array.from({ length: 27 }, (_, i) => get('generator' + (i + 1)))
  const pilots = sets.map((_, i) => get('pilot' + (i + 1)))
  const cutter = get('cutter'),
    drum = get('drum'),
    plate = get('plate'),
    raw = get('raw')
  let revision = -1,
    world
  return (s, alpha, time, dawn, compact = false) => {
    const still = s.settings.reduced,
      low = compact || s.settings.low,
      p = s.power
    if (world !== s) {
      for (const id of ids) fleet[id] = rig(get, id)
      link(cutter, drum, 0.58, 0.294)
      for (let i = 0; i < sets.length; i++) if (pilots[i]) link(sets[i], pilots[i], 0, 0)
    }
    if (world !== s || revision !== s.revision) {
      world = s
      revision = s.revision
      for (let i = 0; i < sets.length; i++) {
        const g = s.generators[i],
          set = sets[i]
        // Keep spare generators in the Studio object registry without
        // traversing fifty-four unused glTF nodes on each renderer submission.
        if (g && !set.parent) game.scene.add(set)
        if (!g && set.parent) set.removeFromParent()
        set.visible = !!g
        if (g) set.position.set(X(g.cell), 0.022, Z(g.cell))
      }
      for (const id of ['A', 'B']) {
        const i = s.seams[id].cell
        get(id).position.set(X(i), 0, Z(i))
        get('socket' + id)?.position.set(X(i), 0, Z(i))
      }
    }
    for (let i = 0; i < s.generators.length; i++) if (pilots[i]) pilots[i].visible = s.generators[i].on
    get('A').scale.y = s.seams.A.ore ? 0.74 + (0.26 * s.seams.A.ore) / 88 : 0.16
    get('B').scale.y = !s.seams.B.ore ? 0.16 : s.produced >= 8 ? 1.16 : 0.74
    get('beacon').rotation.y = still ? 0 : time * 2.8
    get('platform').position.y = 0.172 + smooth(dawn) * 4.2
    for (const id of ['depot', 'crusher', 'belt']) get(id + 'Lamp').visible = p[id]
    get('liftLamp').visible = p.spare >= 20 || dawn > 0
    const work = s.crusherWork + (p.crusher && s.crusherOre ? alpha * (s.resonance ? 1 : 2) : 0)
    get('jaw').position.y = 1.242 + (still ? 0 : Math.sin((work * Math.PI) / 10) * 0.156)
    raw.visible = s.raw > 0
    raw.position.y = 0.928
    raw.scale.y = 0.31 + s.raw / 24
    plate.visible = !!s.beltPlate
    if (plate.visible) plate.position.set(-3 - (s.beltWork + (p.belt ? alpha : 0)) * 0.1, 0.608, 0)
    for (const id of ids) fleet[id].body.visible = false
    for (const t of s.trucks) {
      fleet[t.id].body.visible = true
      pose(fleet[t.id], t, s, alpha)
    }
    cutter.visible = s.cuts.length > 0
    // The host walks hidden subtrees too. Leave inactive multi-part rigs
    // in the SDK registry but off the bridge on compact screens. All live
    // wheel, tray and payload transforms follow the same simulation below.
    for (const body of [fleet.H02.body, fleet.H03.body, cutter]) {
      if (low && !body.visible) {
        if (body.parent) body.removeFromParent()
      } else if (!body.parent) game.scene.add(body)
    }
    if (cutter.visible) {
      const target = s.cuts[0]
      const dir = [1, 32, -1, -32].find((d) => s.roads[target - d]) || 1
      const a = yaw(dir),
        progress = s.cutWork + (p.cutter ? alpha : 0)
      const reach = 1.75 - (0.622 * progress) / 30
      cutter.position.set(X(target) - Math.cos(a) * reach, 0.027, Z(target) + Math.sin(a) * reach)
      cutter.rotation.y = a
      drum.rotation.z = still ? 0 : -progress * 0.56
    }
  }
}
