import * as THREE from 'three'
import { makeModels } from '../../arcade/src/models.js'
import { inserts } from './inserts.js'
import { makeDots } from './dots.js'
import { bumpers, flippers, plunger, radius } from './table.js'

export const paints = ['#e02a44', '#1fae8f', '#f0a21c', '#2f7fd6', '#efe6cf']
export const roof = { x: -0.18, y: 0.62, z: -1.72 }
const ease = (t) => 1 - (1 - t) ** 3, clamp = (v) => Math.min(1, Math.max(0, v))
/** Everything on the table that moves or shines, set from what `play` and the rules say. */
export function makeMachine(game, play, panel) {
  const get = (id) => game.objects.get(id), woods = [], colours = new Float32Array(inserts.length * 3), pixels = new Uint8Array(32 * 4).fill(255), row = new THREE.DataTexture(pixels, 32, 1)
  row.needsUpdate = true
  for (const [id, object] of game.objects) if (id.startsWith('wood-')) object.traverse((part) => {
    if (part.isMesh) woods.push(part.material)
  })
  for (const { uniforms } of woods) {
    uniforms.imageMap2.value = row
    const art = uniforms.imageMap.value
    art.generateMipmaps = true
    art.minFilter = THREE.LinearMipmapLinearFilter
    art.anisotropy = 8
    art.needsUpdate = true
  }
  const materialOf = (id) => {
    let found
    get(id).traverse((part) => part.isMesh && (found ??= part.material))
    return found
  }
  const caps = bumpers.map((_, i) => materialOf('cap-' + i)), picture = materialOf('picture'), dots = makeDots(game, { y: panel.y, z: panel.z, wide: panel.wide, high: panel.high })
  const lights = Object.fromEntries((game.project.lights ?? []).map(({ id, intensity }) => [id, { light: game.lights.get(id), full: intensity }]))
  const made = makeModels(game, ['car-body', 'table', 'backbox']), parts = ['frame', 'engine', 'wheels', 'gearbox', 'exhaust', 'body'], down = [0, 0, 0, 0], arrive = {}, turn = new THREE.Quaternion(), axis = new THREE.Vector3(), was = []
  let body, spin = 205, gate = 0, flash = 0, pull = 0, leaving = -1
  /** Two more machines in the row. Nobody plays there, so they are dim. */
  function neighbours() {
    const art = new THREE.MeshBasicMaterial({ map: materialOf('ball-0').uniforms.imageMap.value, color: '#4a5268', side: THREE.DoubleSide }), sheet = new THREE.PlaneGeometry(5, 10.6), front = new THREE.BoxGeometry(5.36, 3.35, 0.04)
    for (const id of ['table', 'backbox']) for (const { material } of made.parts(id)) {
      material.color.multiplyScalar(0.4)
      material.emissive?.multiplyScalar(0.25)
    }
    for (const m of [-1, 1]) {
      const all = new THREE.Group(), wood = new THREE.Mesh(sheet, art), glass = new THREE.Mesh(front, picture)
      all.add(made.copy('table'), made.copy('backbox'), wood, glass)
      wood.rotation.x = -Math.PI / 2
      wood.scale.y = -1
      glass.position.set(0, 4.05, -5.77)
      all.position.set(m * 9.4, -0.3, -0.6)
      all.rotation.y = m * -0.05
      all.traverse((part) => (part.castShadow = part.receiveShadow = false))
      game.scene.add(all)
    }
  }
  const machine = {
    colours,
    dots,
    /** Which parts the car has. The one that is new comes down on the lift. */
    fit(fitted, fresh) {
      machine.fitted = [...fitted]
      if (fresh) arrive[fresh] = 0
    },
    fitted: [],
    paint: 0,
    /** The finished car drives away, and a bare chassis takes its place. */
    leave() {
      leaving = 0
    },
    flash(much = 1) {
      flash = Math.max(flash, much)
    },
    step(dt, clock, level) {
      for (let i = 0; i < inserts.length; i++) for (let k = 0; k < 3; k++) pixels[i * 4 + k] = Math.round(Math.sqrt(clamp(colours[i * 3 + k])) * 255)
      row.needsUpdate = true
      flippers.forEach(({ side }, i) => (get('flipper-' + i).rotation.y = side < 0 ? -play.bats[i].angle : Math.PI + play.bats[i].angle))
      bumpers.forEach((_, i) => {
        const hit = play.kicked.bumpers[i] > 0 ? 1 : 0
        get('ring-' + i).position.y = 0.37 - 0.2 * Math.sin(Math.min(1, play.kicked.bumpers[i] / 0.14) * Math.PI)
        caps[i].emissiveIntensity = (0.25 + 0.25 * Math.sin(clock * 3 + i * 2.1) ** 2) * level + hit * 2.6 + flash * 1.4
        lights['bumper-' + i].light.intensity = lights['bumper-' + i].full * (level * 0.8 + hit * 4 + flash * 2)
      })
      ;[0, 1].forEach((i) => (lights['low-' + i].light.intensity = lights['low-' + i].full * (level + (play.kicked.slings[i] > 0 ? 3 : 0) + flash)))
      lights.back.light.intensity = lights.back.full * (0.75 * level + 0.35 + flash)
      picture.uniforms.power.value = 0.35 + 0.8 * level
      picture.uniforms.flash.value = flash * 0.8
      flash = Math.max(0, flash - dt * 2.4)
      for (let i = 0; i < 4; i++) {
        down[i] += ((play.down(i) ? 1 : 0) - down[i]) * Math.min(1, dt * 24)
        get('drop-' + i).position.y = -0.42 * down[i]
      }
      for (let i = 0; i < 3; i++) get('stand-' + i).rotation.x = play.kicked.stands[i] > 0 ? -0.22 : 0
      get('spinner').rotation.x = play.spin.angle
      pull += (play.plunger * plunger.reach - pull) * Math.min(1, dt * (play.plunger ? 18 : 60))
      get('rod').position.z = plunger.z + pull
      get('spring').position.z = plunger.z + pull + 0.13
      get('spring').scale.z = 0.62 - pull * 0.8
      const open = play.balls.some((b) => !b.on && Math.hypot(b.x + 0.97, b.z + 4.7) < 0.42) ? 1 : 0
      gate += (open - gate) * Math.min(1, dt * 16)
      get('gate').rotation.x = gate * 1.1
      // Balls roll: each turns about the axis across its way.
      for (let i = 0; i < 5; i++) {
        const b = play.balls[i], node = get('ball-' + i)
        node.visible = !!b && !(b.held > 0.12)
        if (!node.visible) {
          was[i] = null
          continue
        }
        const dx = b.x - (was[i]?.x ?? b.x), dz = b.z - (was[i]?.z ?? b.z), far = Math.hypot(dx, dz)
        if (far > 1e-5 && far < 1) {
          turn.setFromAxisAngle(axis.set(dz / far, 0, -dx / far), far / radius)
          node.quaternion.premultiply(turn)
        }
        was[i] = { x: b.x, z: b.z }
        node.position.set(b.x, b.y + radius, b.z)
      }
      if (!body && made.ready) {
        body = made.copy('car-body')
        for (const { material } of made.parts('car-body')) if (material.vertexColors && material.clearcoat) body.paint = material
        game.scene.add(body)
        neighbours()
      }
      get('car-body').visible = false
      if (leaving >= 0) leaving += dt
      const gone = leaving >= 0 ? clamp(leaving / 1.5) : 0
      if (gone === 1) {
        leaving = -1
        machine.fitted = []
        machine.paint++
      }
      spin += dt * (18 + 160 * gone * gone)
      for (const id of parts) {
        const part = id === 'body' ? body : get('car-' + id)
        if (!part) continue
        const has = id === 'frame' || machine.fitted.includes(id === 'body' ? 'paint' : id)
        part.visible = has
        if (!has) continue
        const key = id === 'body' ? 'paint' : id
        if (key in arrive && (arrive[key] += dt / 1.3) >= 1) delete arrive[key]
        const high = key in arrive ? (1 - ease(clamp(arrive[key]))) * 1.1 : 0
        part.position.set(roof.x, roof.y + high + gone * gone * 3.2, roof.z)
        part.rotation.set(0, (spin * Math.PI) / 180, 0)
        part.scale.setScalar(0.19)
      }
      if (body?.paint) body.paint.color.set(paints[machine.paint % paints.length])
    },
  }
  return machine
}
