import * as THREE from 'three'
import { many } from '../../arcade/src/many.js'
import { gateWide, kicker, lamps, lean, liftAt, middle, netsOf, runs } from './runs.js'

/** The scene objects that the script draws many times. */
export const models = ['gate-red', 'gate-blue', 'net', 'banner', 'lamp', 'tower', 'chair', 'hut', 'fan-0', 'fan-1', 'fan-2', 'fan-3', 'start', 'finish']
const hinge = new THREE.Vector3(1, 0, 0), high = 10.95, wide = 2.6

/** The snow of a kicker, which the ground's own shader paints, with a blue line on its lip. */
function shapeKickers(game, slope) {
  const blue = new THREE.MeshStandardMaterial({ color: '#2456c8', roughness: 0.85 })
  runs.forEach((_, k) => {
    for (const jump of slope.jumps[k]) {
      const across = [-1.35, -0.72, -0.5, -0.3, -0.1, 0.1, 0.3, 0.5, 0.72, 1.35], along = [...Array.from({ length: 14 }, (_, i) => (i / 13) * kicker.long), kicker.long + 0.22], place = [], uv = [], index = []
      const tx = Math.floor((jump.x + 288) / 192), tz = Math.floor((jump.z + 576) / 192), x0 = tx * 192 - 288, z0 = tz * 192 - 576
      const at = (t, side) => [jump.x - jump.s * t + jump.c * side, jump.z - jump.c * t - jump.s * side]
      along.forEach((t, j) => across.forEach((a, i) => {
        const outer = Math.abs(a) > 1, end = j === along.length - 1, side = a * kicker.wide, [x, z] = at(t, side)
        const low = slope.snow(x, z) - 0.25, [hx, hz] = at(Math.min(t, kicker.long - 0.001), Math.max(-0.5, Math.min(0.5, a)) * kicker.wide)
        const y = outer || end ? low : Math.max(low, slope.height(hx, hz) - Math.max(0, Math.abs(a) - 0.5) * 3.2 + 0.03)
        place.push(x, y, z)
        uv.push((x - x0) / 192, 1 - (z - z0) / 192)
        if (i && j) {
          const n = place.length / 3 - 1, w = across.length
          index.push(n - w - 1, n - w, n - 1, n - w, n, n - 1)
        }
      }))
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(place, 3))
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
      geometry.setIndex(index)
      geometry.computeVertexNormals()
      let ground
      game.objects.get('ground-' + (tz * 3 + tx))?.traverse((part) => (ground ??= part.isMesh ? part.material : undefined))
      const mesh = new THREE.Mesh(geometry, ground)
      mesh.castShadow = mesh.receiveShadow = true
      game.scene.add(mesh)
      // Dye on the snow shows where the edge is.
      const paint = [], order = [], strip = (from, to) => {
        const n = paint.length / 3
        for (const [t, side] of [from, [from[0] + to[2], from[1] + to[3]], to, [to[0] + to[2], to[1] + to[3]]]) {
          const [x, z] = at(t, side)
          paint.push(x, slope.height(...at(Math.min(t, kicker.long - 0.001), side)) + 0.05, z)
        }
        order.push(n, n + 1, n + 2, n + 1, n + 3, n + 2)
      }
      const half = kicker.wide / 2
      for (let i = 0; i < 8; i++) strip([kicker.long - 0.5, -half + i], [kicker.long - 0.5, -half + i + 1, 0.42, 0])
      for (const side of [-half, half - 0.22]) for (let t = 1; t < kicker.long - 1; t++) strip([t, side], [t + 1, side, 0, 0.22])
      const dye = new THREE.BufferGeometry()
      dye.setAttribute('position', new THREE.Float32BufferAttribute(paint, 3))
      dye.setIndex(order)
      dye.computeVertexNormals()
      const lines = new THREE.Mesh(dye, blue)
      blue.side = THREE.DoubleSide
      lines.receiveShadow = true
      game.scene.add(lines)
    }
  })
}
/** A chairlift that runs all day. */
function makeLift(game, made, slope) {
  const top = 552, foot = -552, posts = [], step = (top - foot) / 9
  for (let i = 0; i < 10; i++) posts.push({ x: liftAt, z: top - i * step, y: slope.snow(liftAt, top - i * step) })
  many(game, made, 'tower', posts)
  const cable = (z) => {
    const u = Math.min(8.9999, Math.max(0, (top - z) / step)), i = Math.floor(u), t = u - i
    return posts[i].y + (posts[i + 1].y - posts[i].y) * t + high - 7.2 * t * (1 - t)
  }
  const steel = new THREE.MeshStandardMaterial({ color: '#20262b', roughness: 0.6 })
  for (const side of [-wide, wide]) {
    const points = Array.from({ length: 73 }, (_, i) => {
      const z = top - ((top - foot) * i) / 72
      return new THREE.Vector3(liftAt + side, cable(z) + 0.04, z)
    })
    const rope = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 144, 0.035, 4), steel)
    game.scene.add(rope)
  }
  const count = 40, chairs = many(game, made, 'chair', Array.from({ length: count }, () => ({ x: liftAt, y: 0, z: 0 })), { receive: false }), place = { x: 0, y: 0, z: 0, turn: 0 }, long = top - foot
  let time = 0, next = 0
  const put = (i) => {
    const s = ((i / count) * 2 * long + time * 4.2) % (2 * long), rising = s < long, z = rising ? foot + s : top - (s - long)
    place.x = liftAt + (rising ? wide : -wide)
    place.z = z
    place.y = cable(z)
    place.turn = rising ? Math.PI : 0
    chairs.set(i, place)
  }
  for (const mesh of chairs.group.children) mesh.frustumCulled = false
  return {
    /** Only chairs near enough to be seen move in every frame. The others take turns. */
    step(dt, { z }) {
      time += dt
      next = (next + 1) % 4
      for (let i = 0; i < count; i++) {
        const s = ((i / count) * 2 * long + time * 4.2) % (2 * long), at = s < long ? foot + s : top - (s - long)
        if (Math.abs(at - z) < 150 || i % 4 === next) put(i)
      }
      chairs.done()
    },
  }
}

/** The light around the heads of the lamps, as the frosty air shows it. */
function makeHalos(game, places) {
  const geometry = new THREE.BufferGeometry(), tall = { value: 900 }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(places.flatMap((p) => [p.x, p.y, p.z]), 3))
  const halos = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms: { tall }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'uniform float tall;varying float vSeen;void main(){vec4 p=viewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;gl_PointSize=clamp(tall*2.6/max(1.,-p.z),2.,260.);vSeen=smoothstep(2.,14.,-p.z)*exp(p.z/420.);}',
    fragmentShader: 'varying float vSeen;void main(){float r=length(gl_PointCoord-.5)*2.;float a=pow(max(0.,1.-r),2.6)*.34+smoothstep(.12,.02,r)*.9;gl_FragColor=vec4(vec3(1.,.80,.52)*a*vSeen,1.);\n#include <colorspace_fragment>\n}',
  }))
  halos.renderOrder = 5
  halos.userData.step = () => (tall.value = window.innerHeight / Math.tan((game.camera.fov * Math.PI) / 360))
  return halos
}
/** Everything beside the snow that the script puts there. */
export function makeScenery(game, made, slope, course) {
  shapeKickers(game, slope)
  const chairlift = makeLift(game, made, slope)
  const shown = runs.map((run, k) => {
    const group = new THREE.Group(), add = (all) => {
      group.add(all.group)
      return all
    }
    game.scene.add(group)
    // Gates: two poles each. The flags point away from the way through.
    const poles = { red: [], blue: [] }, list = []
    for (const [i, g] of course.of(k).gates.entries()) for (const side of [-1, 1]) {
      const x = g.x + (side * gateWide) / 2, tone = g.red ? 'red' : 'blue', pole = { gate: i, x, z: g.z, y: slope.height(x, g.z) - 0.02, turn: side > 0 ? 0 : Math.PI, side, tone, at: poles[tone].length, bent: 0, fast: 0, way: 0 }
      poles[tone].push(pole)
      list.push(pole)
    }
    const drawn = { red: add(many(game, made, 'gate-red', poles.red)), blue: add(many(game, made, 'gate-blue', poles.blue)) }
    const nets = netsOf(k)
    // The net's own line goes along X.
    if (nets.length) add(many(game, made, 'net', nets.map((n) => ({ x: n.x, z: n.z, y: slope.snow((n.x + n.endX) / 2, (n.z + n.endZ) / 2) + (slope.snow(n.x, n.z) - slope.snow(n.endX, n.endZ)) / 2 - 0.06, turn: Math.atan2(-(n.endZ - n.z), n.endX - n.x), tilt: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.atan2(slope.snow(n.endX, n.endZ) - slope.snow(n.x, n.z), 8)) })), { cast: false }))
    // Start and finish stand across the run.
    for (const [id, z] of [['start', course.start], ['finish', course.finish]]) {
      const x = middle(run, z), way = Math.atan2(-lean(run, z), 1)
      add(many(game, made, id, [{ x, y: Math.min(slope.snow(x - 6, z), slope.snow(x + 6, z)) - 0.1, z, turn: way, size: Math.min(1.35, run.half / 7.6) }]))
    }
    // Banners and people at the finish, and some at every jump.
    const banners = [], fans = [[], [], [], []], crowd = []
    let seed = 11 + k * 7
    const random = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646
    const watch = (z, side, off) => {
      const x = middle(run, z) + side * off * Math.hypot(1, lean(run, z)), kind = Math.floor(random() * 4), fan = { x, y: slope.snow(x, z) - 0.04, z, turn: (side > 0 ? -1 : 1) * (Math.PI / 2 - 0.5 * random()), size: 0.92 + random() * 0.16, kind, at: fans[kind].length, beat: 4 + random() * 3, begin: random() * 6 }
      fans[kind].push(fan)
      crowd.push(fan)
    }
    for (const side of [-1, 1]) {
      for (let i = 0; i < 9; i++) {
        const z = course.finish + 20 - i * 3.06, x = middle(run, z) + side * (run.half + 0.9)
        banners.push({ x, y: slope.snow(x, z) - 0.05, z, turn: side * (Math.PI / 2) })
      }
      for (let i = 0; i < 22; i++) watch(course.finish + 19 - i * 1.15 - random() * 0.5, side, run.half + 2 + (i % 2) * 1.1 + random() * 0.4)
      for (const jump of course.of(k).jumps) for (let i = 0; i < 4; i++) watch(jump.z - 7 - i * 1.6 - random(), side, run.half + 0.8 + random() * 1.2)
    }
    add(many(game, made, 'banner', banners))
    const people = fans.map((own, i) => add(many(game, made, 'fan-' + i, own)))
    let halos
    if (k === 2) {
      const posts = lamps().map((l) => ({ x: l.x, z: l.z, y: slope.snow(l.x, l.z), turn: Math.atan2(l.az - l.z, -(l.ax - l.x)) + Math.PI }))
      add(many(game, made, 'lamp', posts, { receive: false }))
      halos = makeHalos(game, posts.flatMap((l) => [-0.6, 0.6].map((s) => ({ x: l.x + Math.cos(l.turn) * 0.3 + Math.sin(l.turn) * s, y: l.y + 8.85, z: l.z - Math.sin(l.turn) * 0.3 + Math.cos(l.turn) * s }))))
      group.add(halos)
    }
    group.visible = false
    return { group, poles: list, drawn, nets, crowd, people, halos }
  })
  // Huts where the runs end and one where they begin.
  const huts = runs.map((run, k) => {
    const z = course.finish - 34, side = [-1, 1, 1][k]
    return { x: middle(run, z) + side * (run.half + 13), z, turn: -side * 0.9 }
  })
  huts.push({ x: middle(runs[0], 548) + 26, z: 556, turn: -0.5 }, { x: middle(runs[2], 548) - 27, z: 556, turn: 0.5 })
  many(game, made, 'hut', huts.map((h) => ({ ...h, y: Math.min(...[[-4, -3], [4, -3], [-4, 3], [4, 3]].map(([a, b]) => slope.snow(h.x + a, h.z + b))) + 0.35 })))
  const tilt = new THREE.Quaternion(), spot = {}
  let current = 0
  const scenery = {
    of: (k) => shown[k],
    show(k) {
      current = k
      shown.forEach((s, i) => (s.group.visible = i === k))
    },
    /** Something touches a pole: it swings down and comes up again. */
    push(pole, strength) {
      pole.fast += strength
    },
    step(dt, position) {
      chairlift.step(dt, position)
      const { poles, drawn, crowd, people, halos } = shown[current]
      halos?.userData.step()
      const changed = {}
      for (const pole of poles) {
        if (!pole.fast && !pole.bent) continue
        // A stiff spring in the snow.
        const steps = 2
        for (let i = 0; i < steps; i++) {
          pole.fast += (-pole.bent * 90 - pole.fast * 5.5) * (dt / steps)
          pole.bent = Math.min(1.45, Math.max(-0.7, pole.bent + pole.fast * (dt / steps)))
        }
        if (Math.abs(pole.bent) < 0.002 && Math.abs(pole.fast) < 0.02) pole.bent = pole.fast = 0
        drawn[pole.tone].set(pole.at, Object.assign(spot, pole, { size: 1, tilt: tilt.setFromAxisAngle(hinge, (pole.side > 0 ? -1 : 1) * pole.bent) }))
        changed[pole.tone] = true
      }
      for (const tone in changed) drawn[tone].done()
      let moved = false
      for (const fan of crowd) {
        if (Math.abs(fan.z - position.z) > 60) continue
        fan.begin += dt * fan.beat
        people[fan.kind].set(fan.at, Object.assign(spot, fan, { tilt: undefined, y: fan.y + Math.abs(Math.sin(fan.begin)) * 0.13 }))
        moved = true
      }
      if (moved) for (const p of people) p.done()
    },
  }
  return scenery
}
