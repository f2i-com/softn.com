import * as THREE from 'three'
import { makeGlows } from '../../arcade/src/glows.js'
import { many } from '../../arcade/src/many.js'
import { makePuffs } from '../../arcade/src/puffs.js'
import { box, crane as frame, lane, placeOf, quay } from './harbour.js'
import { floods, looks } from './looks.js'
import { makeGuides, makeRain } from './weather.js'

const p = new THREE.Vector3(), q = new THREE.Quaternion(), a = new THREE.Vector3(), b = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), zAxis = new THREE.Vector3(0, 0, 1), xAxis = new THREE.Vector3(1, 0, 0)
const axles = [[-7.05, 0.98], [-4.55, 0.93], [2, 0.93], [3.2, 0.93]]
/** Everything that moves with the game but has no weight in it: ropes, wheels, gulls, water, lamps and rain. */
export function makeScene(game, crane, stow, models) {
  const get = (id) => game.objects.get(id), puffs = makePuffs(game, 260), rain = makeRain(game), glows = makeGlows(game, 24), guides = makeGuides(game)
  const wheels = many(game, models, 'wheel', Array.from({ length: 16 }, () => ({ x: 0, y: -90, z: 0 })), { cast: false })
  const birds = Array.from({ length: 6 }, (_, i) => ({ r: 9 + i * 5, high: 13 + ((i * 7) % 9), speed: (0.13 + 0.03 * i) * (i % 2 ? 1 : -1), at: i * 1.3 }))
  const gulls = ['gull', 'wing-0', 'wing-1'].map((id) => many(game, models, id, birds.map(() => ({ x: 0, y: -90, z: 0 })), { cast: false, receive: false }))
  const roll = new THREE.Quaternion(), bank = new THREE.Quaternion(), white = new THREE.Color('#ffffff'), gold = new THREE.Color('#ffce1f')
  for (const id of ['sea', 'quay']) get(id).frustumCulled = false
  let look = looks[0], clock = 0
  const uniforms = (id) => get(id)?.material?.uniforms
  const scene = {
    puffs, guides,
    /** How much room there is below what hangs on the crane. */
    below: 0,
    /** The settings of the project for one of the three lights. */
    project(project, i) {
      const { sun, sunColor, sunDirection, background, fog, environment, lens, lamps } = looks[i]
      return { ...project, sun, sunColor, sunDirection, background, fog, environment, lens: { ...project.lens, ...lens }, lights: project.lights.map((l, k) => ({ ...l, intensity: floods[k].power * lamps })) }
    },
    /** After the scene has been set up again: which light, and which name is on the ship. */
    begin(i, name) {
      look = looks[i]
      const from = uniforms('fore')
      for (const [id] of game.objects) if (/^(cargo|set|yard|fore|aft)-?/.test(id)) {
        const u = uniforms(id)
        if (!u) continue
        // They share the pictures of one stack, also when those are still on their way.
        for (const k of ['imageMap', 'imageMap1']) u[k] = from[k]
        u.named.value = 1
        u.wet.value = look.wet
      }
      Object.assign(uniforms('sea').rain, { value: look.rain })
      uniforms('sea').chop.value = look.chop
      uniforms('sea').lamps.value = look.lamps
      uniforms('quay').wet.value = look.wet
      uniforms('quay').rain.value = look.rain
      for (const k of [0, 1, 2]) get('name-' + k).visible = k === name
      get('feeler').visible = true
      get('feeler').material.visible = false
      puffs.light({ ...game.project, ...look })
      puffs.values.tone.value.set('#e8f2f4')
      puffs.values.mist.value = 0
      stow.cargo.forEach(scene.paint)
    },
    /** The colours of one container. */
    paint(c) {
      for (const kind of ['cargo-', 'set-']) {
        const o = get(kind + c.i), u = o.material.uniforms
        o.material.visible = c.kind !== 'tank'
        u.brand.value = c.kind === 'cold' ? 5 : c.brand
        u.code.value = c.i % 8
        u.cold.value = c.kind === 'cold' ? 1 : 0
      }
    },
    splash(x, z, fast) {
      const s = uniforms('sea').splash.value
      s.set(x, z, Math.min(1.4, fast / 8), uniforms('sea').time?.value ?? game.time)
      for (let i = 0; i < 46; i++) {
        const t = Math.random() * 6.283, v = 1 + Math.random() * 3.4
        puffs.add(x + Math.cos(t) * 2, quay.water + 0.2, z + Math.sin(t) * 1.4, Math.cos(t) * v, 3 + Math.random() * 7, Math.sin(t) * v, 0.9 + Math.random(), 0.3, 1.5 + Math.random(), 0.5)
      }
    },
    /** Dust or spray along the lower edges of a container that has landed. */
    thud(o, hard) {
      const n = Math.round(6 + hard * 9)
      for (let i = 0; i < n; i++) {
        const s = Math.random() < 0.5 ? -1 : 1, along = Math.random() - 0.5
        puffs.add(o.x + along * box[0], o.y - box[1] / 2 + 0.05, o.z + (s * box[2]) / 2, along * 1.4, 0.3, s * (0.8 + hard * 0.8), 0.7 + Math.random() * 0.6, 0.2, 0.9 + hard * 0.4, 0.16)
      }
    },
    /** `aim` is the container to fetch, or the place { slot } to bring it to. */
    step(dt, aim, helps, gust) {
      clock += dt
      const o = crane.object, loaded = crane.body !== 'feeler', { ship } = stow
      get('crane').position.x = crane.x
      get('trolley').position.set(crane.x, frame.boom, crane.z)
      const hook = get('spreader')
      hook.quaternion.copy(o.quaternion)
      hook.position.copy(o.position).add(p.set(0, loaded ? box[1] / 2 : -crane.high / 2, 0).applyQuaternion(o.quaternion))
      for (let i = 0; i < 4; i++) {
        const x = i % 2 ? 1.5 : -1.5, z = i > 1 ? 0.75 : -0.75, r = get('rope-' + i)
        a.set(crane.x + x, frame.boom + 0.1, crane.z + z)
        b.set(x, 1.5, z).applyQuaternion(hook.quaternion).add(hook.position)
        r.position.copy(a).add(b).multiplyScalar(0.5)
        a.sub(b)
        r.scale.y = a.length()
        r.quaternion.setFromUnitVectors(up, a.normalize())
      }
      // What belongs to the ship goes with it.
      const s = get('ship')
      for (const k of [0, 1, 2]) {
        get('name-' + k).position.copy(s.position)
        get('name-' + k).quaternion.copy(s.quaternion)
      }
      get('moorings').visible = ship.away < 0.05
      const at = ship.away > 200
      for (const id of ['ship', 'fore', 'aft']) get(id).visible = !at
      const tank = stow.cargo.find((c) => c.kind === 'tank' && c.place !== 'gone' && c.place !== 'away'), t = get('tank')
      t.visible = !!tank
      if (tank) {
        const c = get((tank.place === 'hook' || tank.place === 'loose' || tank.place === 'wreck' ? 'cargo-' : 'set-') + tank.i)
        t.position.copy(c.position)
        t.quaternion.copy(c.quaternion)
      }
      stow.trucks.forEach((truck, n) => {
        q.setFromAxisAngle(zAxis, truck.turn)
        axles.forEach(([x, z], k) => {
          for (const j of [0, 1]) wheels.set(n * 8 + k * 2 + j, truck.state === 'away' ? { x: 0, y: -90, z: 0 } : { x: truck.x + x, y: 0.52, z: lane.z + (j ? z : -z), tilt: q })
        })
      })
      wheels.done()
      flock()
      water(dt, ship)
      for (const c of stow.cargo) {
        const on = aim?.cargo === c && !stow.hung ? 1 : 0
        for (const kind of ['cargo-', 'set-']) get(kind + c.i).material.uniforms.chosen.value = on
      }
      marks(aim, o, helps)
      guides.step(dt)
      lamps()
      rain.step(dt, look.rain > 0, gust)
      puffs.values.wind.value.x = 0.5 + gust * 1.6
      puffs.step(dt)
    },
  }
  function water(dt, ship) {
    const u = uniforms('sea'), high = stow.cargo.reduce((n, c) => (c.place === 'ship' ? Math.max(n, c.slot.tier + 1) : n), 1)
    u.away.value = ship.away
    u.heel.value = ship.heel
    u.sunk.value = ship.sink
    u.load.value += (high * 2 - u.load.value) * Math.min(1, dt)
  }
  function flock() {
    if (look.rain) {
      for (const g of gulls) g.group.visible = false
      return
    }
    birds.forEach((bird, i) => {
      const t = bird.at + clock * bird.speed, x = Math.cos(t) * bird.r * 1.5 - 4, z = Math.sin(t) * bird.r - 24 - bird.r, y = bird.high + Math.sin(clock * 0.4 + i) * 1.6, turn = -t + (bird.speed > 0 ? -Math.PI / 2 : Math.PI / 2)
      // They glide, and beat their wings now and then.
      const beat = Math.max(0, Math.sin(clock * 0.5 + i * 2)) ** 2, flap = 0.12 + Math.sin(clock * 9 + i) * 0.55 * beat
      bank.setFromAxisAngle(xAxis, Math.sign(bird.speed) * -0.3)
      gulls[0].set(i, { x, y, z, turn, tilt: bank, size: 1.7 })
      for (const k of [0, 1]) gulls[k + 1].set(i, { x, y, z, turn, tilt: roll.setFromAxisAngle(xAxis, k ? flap : -flap).premultiply(bank), size: 1.7 })
    })
    for (const g of gulls) {
      g.group.visible = true
      g.done()
    }
  }
  function marks(aim, o, helps) {
    const { target, land, frame: tone } = guides, slot = aim?.slot
    target.visible = !!slot && helps
    if (slot) {
      target.position.copy(stow.ship.out(p.fromArray(placeOf(slot))))
      target.quaternion.copy(stow.ship.quaternion)
      target.scale.set(box[0] + 0.04, box[1] + 0.04, box[2] + 0.04)
    }
    // Only so high that the frame says something.
    land.visible = helps
    if (!helps) return
    const foot = crane.foot, hit = game.physics.raycast([o.position.x, foot - 0.03, o.position.z], [0, -1, 0], 30, { ignore: crane.body }), base = Math.max(quay.water + 0.1, hit?.point[1] ?? quay.water)
    scene.below = foot - base
    land.visible = foot - base > 0.25
    if (!land.visible) return
    land.position.set(o.position.x, base + 0.05, o.position.z)
    land.rotation.y = Math.atan2(-a.set(1, 0, 0).applyQuaternion(o.quaternion).z, a.x)
    land.scale.set(box[0], 1, box[2])
    const near = stow.near
    tone.tone.value.copy(near && near.far < 0.3 ? gold : white)
    tone.strong.value = Math.min(1, (foot - base) / 0.8) * (near && near.far < 0.3 ? 1 : 0.7)
  }
  function lamps() {
    glows.begin()
    if (look.lamps) {
      const n = look.lamps
      for (const x of [-34, 34]) for (const k of [-1.1, 0, 1.1]) glows.add(x + k, 21.4, 13.5, 2.6, 0.9 * n, 0.72 * n, 0.46 * n)
      for (const x of [-6.7, 6.7]) for (const z of [1.1, 8.6]) glows.add(crane.x + x, 13.8, z, 1.9, 0.8 * n, 0.66 * n, 0.42 * n)
      for (const t of stow.trucks) if (t.state !== 'away') for (const z of [-0.95, 0.95]) {
        glows.add(t.x - 7.6, 1, lane.z + z, 1.3, 0.8 * n, 0.74 * n, 0.6 * n)
        glows.add(t.x + 3.95, 0.86, lane.z + z, 0.7, 0.8 * n, 0.12 * n, 0.06 * n)
      }
    }
    // Lamps that turn on the trucks, and the red one on top of the crane.
    const blink = Math.max(0, Math.sin(clock * 7)) ** 6
    if (blink > 0.05) for (const t of stow.trucks) if (t.v > 0.2) glows.add(t.x - 6.25, 3.13, lane.z + 0.9, 1.5, blink, 0.5 * blink, 0.08 * blink)
    glows.add(crane.x, frame.boom + 0.9 + 13.7, 0.1, 1.2, 0.8, 0.12, 0.08)
    glows.done()
  }
  return scene
}
